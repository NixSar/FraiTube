import { SabrStream } from 'googlevideo/sabr-stream'
import type { FormatStream, SabrFormat } from 'googlevideo/shared-types'
import { base64ToU8, buildSabrFormat } from 'googlevideo/utils'
import { createBackoffTracker, waitMs, type BackoffTracker } from './backoff'
import { BackoffLoopError, StreamRefusedError } from './errors'
import type { ByteRange } from './fileIndex'
import { openFiles, type FileTrack, type MediaFile } from './files'
import type { StreamFormat } from './formats'
import { createRefusalCounter } from './refusal'

export type { SabrFormat }
export { BACKOFF_LOOP_LIMIT, createBackoffTracker, type BackoffTracker } from './backoff'
export { BackoffLoopError, isLimitError, StreamRefusedError } from './errors'
export { REFUSAL_LIMIT, createRefusalCounter, type RefusalCounter } from './refusal'
export {
  listAudioTracks,
  listQualities,
  pickAudioFormat,
  pickVideoFormat,
  qualityHeight,
  type AudioTrack,
  type Quality,
  type StreamFormat,
  type VideoLimits
} from './formats'

/** What YouTube returned for one video's SABR stream. */
export interface SabrInput {
  videoId: string
  serverAbrStreamingUrl: string
  ustreamerConfig: string
  clientInfo: { clientName: number; clientVersion: string; osName?: string; osVersion?: string }
  poToken: string
  formats: Record<string, unknown>[]
}

/** What YouTube returned for a video it gives as plain files, one for each format. */
export interface FileInput {
  videoId: string
  formats: Record<string, unknown>[]
}

export type StreamInput = SabrInput | FileInput

export interface OpenOptions {
  /** Left out for a live stream, which then starts at its live edge. */
  startTimeMs?: number
  videoFormat: StreamFormat
  audioFormat: StreamFormat
  fetch: typeof fetch
  /** Mints a fresh proof of origin token when YouTube rejects the current one. */
  mintPoToken?: () => Promise<string>
  /** Fetches fresh streaming data when the server asks for it or the stream URL expires. */
  reloadStreaming?: (reloadToken?: string) => Promise<{ serverAbrStreamingUrl: string; ustreamerConfig: string }>
  onError?: (error: Error) => void
  /** The server rejected the stream's proof of origin token. */
  onRejected?: () => void
}

/** The stream protection status with which the server rejects a proof of origin token. */
const PROTECTION_REJECTED = 3

// Back-off owed by each video's streams, so a restart after a seek or quality switch still waits.
const trackers = new WeakMap<SabrInput, BackoffTracker>()

function trackerFor(input: SabrInput): BackoffTracker {
  let tracker = trackers.get(input)
  if (!tracker) {
    tracker = createBackoffTracker()
    trackers.set(input, tracker)
  }
  return tracker
}

export interface OpenedStream {
  video: ReadableStream<ArrayBufferView>
  audio: ReadableStream<ArrayBufferView>
  abort(): void
}

function readRange(value: unknown): ByteRange | undefined {
  const range = value as { start?: string; end?: string } | undefined
  return range?.end === undefined ? undefined : { start: Number(range.start ?? 0), end: Number(range.end) }
}

function readFile(format: Record<string, unknown>): MediaFile | undefined {
  const { url, initRange, indexRange, contentLength } = format
  return typeof url === 'string' ? { url, init: readRange(initRange), index: readRange(indexRange), size: Number(contentLength ?? 0) } : undefined
}

/** Converts YouTube's adaptive formats into the shape the SABR protocol uses, with the names of their languages and their files. */
export function listFormats(input: StreamInput): StreamFormat[] {
  return input.formats.map((format) => {
    const name = (format as { audioTrack?: { displayName?: unknown } }).audioTrack?.displayName
    const file = readFile(format)
    return {
      ...buildSabrFormat(format as unknown as FormatStream),
      ...(typeof name === 'string' && name !== '' && { audioTrackName: name }),
      ...(file && { file })
    }
  })
}

function fileTrack({ file, bitrate }: StreamFormat): FileTrack {
  if (!file) {
    throw new Error('YouTube gave no file for this format')
  }
  return { file, bitrate }
}

/** Opens the chosen formats of a video, starting at the given time, in the manner YouTube gave it. */
export function openStream(input: StreamInput, options: OpenOptions): OpenedStream {
  if ('serverAbrStreamingUrl' in input) {
    return openSabr(input, options)
  }
  const { startTimeMs, videoFormat, audioFormat, fetch, onError } = options
  return openFiles({ startTimeMs, video: fileTrack(videoFormat), audio: fileTrack(audioFormat), fetch, onError })
}

/**
 * Opens a SABR stream for the chosen formats, starting at the given time.
 * A token minted after a rejection and fresh streaming data are stored on `input`, so later streams of the same video start with them.
 */
function openSabr(input: SabrInput, options: OpenOptions): OpenedStream {
  const { mintPoToken, reloadStreaming } = options
  const tracker = trackerFor(input)
  const stopped = new AbortController()
  const refusals = createRefusalCounter()
  let firstToken = true
  let firstRequest = true

  // The library keeps the server's latest request policy to itself; its back-off is read here.
  const owedBackoffMs = (): number =>
    (stream as unknown as { nextRequestPolicy?: { backoffTimeMs?: number } }).nextRequestPolicy?.backoffTimeMs ?? 0

  const fetchWithBackoff: typeof fetch = async (url, init) => {
    if (firstRequest) {
      firstRequest = false
      await waitMs(tracker.remainingMs(), stopped.signal)
    } else if (tracker.onRequest(owedBackoffMs())) {
      fail(new BackoffLoopError())
    }
    const response = await options.fetch(url, init)
    // The library would ask a server that refuses the stream ten more times.
    if (refusals.onAnswer(response.status)) {
      fail(new StreamRefusedError())
    }
    return response
  }

  /** Stops the stream and reports why. */
  function fail(error: Error): never {
    options.onError?.(error)
    stop()
    throw error
  }

  const stream = new SabrStream({
    videoId: input.videoId,
    fetchFunction: fetchWithBackoff,
    serverAbrStreamingUrl: input.serverAbrStreamingUrl,
    videoPlaybackUstreamerConfig: input.ustreamerConfig,
    clientInfo: input.clientInfo,
    poToken: input.poToken,
    formats: listFormats(input),
    callbacks: {
      // The stream asks once on start, where the current token is still good; later asks follow a rejection.
      ...(mintPoToken && {
        onMintPoToken: async () => {
          if (firstToken) {
            firstToken = false
          } else {
            input.poToken = await mintPoToken()
          }
          return base64ToU8(input.poToken)
        }
      }),
      // Fresh streaming data is swapped into the running stream, so playback carries on untouched.
      ...(reloadStreaming && {
        onReloadPlayerResponse: async (context) => {
          const fresh = await reloadStreaming(context?.reloadPlaybackParams?.token)
          input.serverAbrStreamingUrl = fresh.serverAbrStreamingUrl
          input.ustreamerConfig = fresh.ustreamerConfig
          return { serverAbrStreamingUrl: fresh.serverAbrStreamingUrl, videoPlaybackUstreamerConfig: fresh.ustreamerConfig }
        }
      })
    }
  })

  function stop(): void {
    if (stopped.signal.aborted) return
    tracker.onStop(owedBackoffMs())
    stopped.abort()
    void stream.abort().catch(() => undefined)
  }

  if (options.onError) {
    stream.on('error', options.onError)
  }
  const { onRejected } = options
  if (onRejected) {
    stream.on('streamProtectionStatusUpdate', (protection) => {
      if (protection.status === PROTECTION_REJECTED) {
        onRejected()
      }
    })
  }

  const { videoStream, audioStream } = stream.start({
    videoFormat: options.videoFormat,
    audioFormat: options.audioFormat,
    ...(options.startTimeMs !== undefined && { startTimeMs: options.startTimeMs }),
    isPostLiveDvr: false,
    // The player pauses reading while it has enough buffered, which must not count as a stall.
    stallDetectionMs: 10 * 60_000
  })

  return {
    video: videoStream,
    audio: audioStream,
    abort: stop
  }
}
