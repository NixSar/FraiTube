import { waitMs } from './backoff'
import { StreamRefusedError } from './errors'
import { positionAt, readPieces, type ByteRange, type FilePiece } from './fileIndex'

/** One format's file. A live one has no ranges: its address hands out numbered pieces. */
export interface MediaFile {
  url: string
  /** The bytes that set the format up. */
  init?: ByteRange
  /** The bytes that list the file's pieces. */
  index?: ByteRange
  /** In bytes. */
  size?: number
}

export interface FileTrack {
  file: MediaFile
  /** In bits a second. */
  bitrate: number
}

export interface FileOptions {
  /** Left out for a live stream, which then starts at its live edge. */
  startTimeMs?: number
  video: FileTrack
  audio: FileTrack
  fetch: typeof fetch
  onError?: (error: Error) => void
}

export interface FileStreams {
  video: ReadableStream<ArrayBufferView>
  audio: ReadableStream<ArrayBufferView>
  abort(): void
}

/** How much of a file one request asks for. */
const REQUEST_SECONDS = 10
const MIN_REQUEST_BYTES = 128 * 1024
const MAX_REQUEST_BYTES = 4 * 1024 * 1024

const MAX_TRIES = 3
const RETRY_WAIT_MS = 1000

/** A live stream starts this many pieces before its newest one, so the next ones are there in time. */
const LIVE_PIECES_BEHIND = 2
/** How long to wait before asking again for a live piece that is not there yet. */
const LIVE_WAIT_MS = 1000

const FORBIDDEN = 403
const NOT_FOUND = 404

type Ask = (url: string) => Promise<Response>

/** The start of a file: the bytes that set its format up, and where its pieces are. */
interface FileHead {
  setup: Uint8Array
  pieces: FilePiece[]
}

// Kept with the file, so a seek or a change back to a quality does not ask for it again.
const heads = new WeakMap<MediaFile, Promise<FileHead>>()

function withParameter(url: string, name: string, value: string | number): string {
  const changed = new URL(url)
  changed.searchParams.set(name, String(value))
  return changed.toString()
}

/** True once the time an address is good until has passed. */
function isExpired(url: string): boolean {
  const expires = Number(new URL(url).searchParams.get('expire'))
  return expires > 0 && Date.now() > expires * 1000
}

async function loadHead(file: MediaFile, init: ByteRange, index: ByteRange, ask: Ask): Promise<FileHead> {
  const response = await ask(withParameter(file.url, 'range', `0-${index.end}`))
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length <= index.end) {
    throw new Error('The video server sent too little of the file')
  }
  return { setup: bytes.slice(init.start, init.end + 1), pieces: readPieces(bytes, init, index) }
}

function headOf(file: MediaFile, ask: Ask): Promise<FileHead> {
  const { init, index } = file
  if (!init || !index) {
    return Promise.reject(new Error('This video file cannot be read in parts'))
  }
  let head = heads.get(file)
  if (!head) {
    head = loadHead(file, init, index, ask)
    head.catch(() => heads.delete(file))
    heads.set(file, head)
  }
  return head
}

async function* bodyChunks(response: Response): AsyncGenerator<Uint8Array> {
  const reader = response.body?.getReader()
  if (!reader) {
    return
  }
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) {
        return
      }
      yield value
    }
  } finally {
    // Ends the download when the stream is stopped in the middle of an answer.
    reader.cancel().catch(() => undefined)
  }
}

/** A file from the piece that holds the start time to its end. The first chunk sets the format up. */
async function* fileChunks({ file, bitrate }: FileTrack, startTimeMs: number, ask: Ask): AsyncGenerator<Uint8Array> {
  const { setup, pieces } = await headOf(file, ask)
  yield setup
  const size = file.size ?? 0
  const step = Math.round(Math.min(MAX_REQUEST_BYTES, Math.max(MIN_REQUEST_BYTES, bitrate / 8 * REQUEST_SECONDS)))
  let position = positionAt(pieces, startTimeMs / 1000)
  while (position < size) {
    const before = position
    for await (const chunk of bodyChunks(await ask(withParameter(file.url, 'range', `${position}-${Math.min(position + step, size) - 1}`)))) {
      position += chunk.length
      yield chunk
    }
    if (position === before) {
      throw new Error('The video server sent an empty answer')
    }
  }
}

/** The number of a live stream's newest piece. */
async function newestPiece(file: MediaFile, ask: Ask): Promise<number> {
  const response = await ask(file.url)
  const number = Number(response.headers.get('x-head-seqnum') ?? response.headers.get('x-sequence-num') ?? Number.NaN)
  await response.body?.cancel()
  if (!Number.isInteger(number)) {
    throw new Error('The video server did not tell where the live stream is')
  }
  return number
}

/** The pieces of a live stream as they come. Each one sets its format up itself. */
async function* liveChunks({ file }: FileTrack, newest: Promise<number>, ask: Ask, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  let number = Math.max(0, await newest - LIVE_PIECES_BEHIND)
  while (!signal.aborted) {
    const response = await ask(withParameter(file.url, 'sq', number))
    const piece = response.ok ? new Uint8Array(await response.arrayBuffer()) : undefined
    if (piece?.length) {
      number++
      yield piece
    } else {
      await waitMs(LIVE_WAIT_MS, signal)
    }
  }
}

/** Streams a video's plain files for the chosen formats, starting at the piece that holds the given time. */
export function openFiles({ startTimeMs, video, audio, fetch, onError }: FileOptions): FileStreams {
  const stopped = new AbortController()
  const { signal } = stopped
  const live = startTimeMs === undefined

  /** Asks the video server, again when an answer fails. Of a live stream a piece not there yet is an answer too. */
  const ask: Ask = async (url) => {
    for (let tries = 1; ; tries++) {
      signal.throwIfAborted()
      let failure: unknown
      try {
        const response = await fetch(url, { signal })
        if (response.ok || live && response.status === NOT_FOUND) {
          return response
        }
        failure = response.status === FORBIDDEN && !isExpired(url)
          ? new StreamRefusedError()
          : new Error(`The video server answered with status ${response.status}`)
      } catch (error) {
        failure = error
      }
      if (signal.aborted || failure instanceof StreamRefusedError || tries === MAX_TRIES) {
        throw failure
      }
      await waitMs(RETRY_WAIT_MS, signal)
    }
  }

  function streamOf(chunks: AsyncGenerator<Uint8Array>): ReadableStream<ArrayBufferView> {
    return new ReadableStream<ArrayBufferView>({
      async pull(controller) {
        try {
          const { value, done } = await chunks.next()
          if (done) {
            controller.close()
          } else {
            controller.enqueue(value)
          }
        } catch (cause) {
          const error = cause instanceof Error ? cause : new Error(String(cause))
          if (!signal.aborted) {
            // One failed track stops the other, and is told once.
            stopped.abort()
            onError?.(error)
          }
          controller.error(error)
        }
      },
      cancel() {
        stopped.abort()
      }
    })
  }

  const abort = (): void => stopped.abort()
  if (live) {
    // Both tracks start at the same piece. The sound is asked, since its pieces are small.
    const newest = newestPiece(audio.file, ask)
    newest.catch(() => undefined)
    return { video: streamOf(liveChunks(video, newest, ask, signal)), audio: streamOf(liveChunks(audio, newest, ask, signal)), abort }
  }
  return { video: streamOf(fileChunks(video, startTimeMs, ask)), audio: streamOf(fileChunks(audio, startTimeMs, ask)), abort }
}
