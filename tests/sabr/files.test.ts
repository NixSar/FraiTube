import { describe, expect, it, vi } from 'vitest'
import { positionAt, readPieces } from '../../packages/sabr/src/fileIndex'
import { openFiles, type FileTrack } from '../../packages/sabr/src/files'
import { isLimitError, listFormats, openStream } from '../../packages/sabr/src/index'

function number(value: number, bytes: number): number[] {
  return Array.from({ length: bytes }, (_, i) => Math.floor(value / 256 ** (bytes - 1 - i)) % 256)
}

/** An MP4 file's `sidx` box over pieces of the given lengths in seconds and sizes in bytes. */
function sidx(pieces: [seconds: number, bytes: number][]): number[] {
  const entries = pieces.flatMap(([seconds, bytes]) => [...number(bytes, 4), ...number(seconds * 1000, 4), ...number(0x90000000, 4)])
  const body = [...number(0, 4), ...number(1, 4), ...number(1000, 4), ...number(0, 4), ...number(0, 4), ...number(0, 2), ...number(pieces.length, 2), ...entries]
  return [...number(body.length + 8, 4), ...Buffer.from('sidx'), ...body]
}

/** An element of a WebM file with its size in eight bytes. */
function element(id: number[], body: number[]): number[] {
  return [...id, 0x01, ...number(body.length, 7), ...body]
}

const INIT = [1, 2, 3, 4, 5, 6, 7, 8]
const PIECES: [number, number][] = [[5, 300_000], [5, 200_000], [4, 100_000]]
const INDEX = sidx(PIECES)
const HEAD = [...INIT, ...INDEX]
const SIZE = HEAD.length + 600_000
const FILE = Uint8Array.from({ length: SIZE }, (_, i) => HEAD[i] ?? i % 251)

const track = (name: string, bitrate = 100_000): FileTrack => ({
  file: { url: `https://rr1.googlevideo.com/videoplayback?c=VISIONOS&name=${name}`, init: { start: 0, end: 7 }, index: { start: 8, end: HEAD.length - 1 }, size: SIZE },
  bitrate
})

/** A video server that gives parts of the file, and writes down which were asked for. */
function server(asked: string[], answer?: (url: URL) => Response | undefined): typeof fetch {
  return (input) => {
    const url = new URL(String(input))
    asked.push(`${url.searchParams.get('name')} ${url.searchParams.get('range') ?? url.searchParams.get('sq') ?? 'newest'}`)
    const [from, to] = (url.searchParams.get('range') ?? '0-0').split('-').map(Number)
    return Promise.resolve(answer?.(url) ?? new Response(FILE.slice(from, (to ?? 0) + 1)))
  }
}

async function readAll(stream: ReadableStream<ArrayBufferView>): Promise<Uint8Array[]> {
  const chunks: Uint8Array[] = []
  const reader = stream.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return chunks
    chunks.push(value as Uint8Array)
  }
}

describe('readPieces', () => {
  it('reads an MP4 file', () => {
    const pieces = readPieces(FILE.slice(0, HEAD.length), { start: 0, end: 7 }, { start: 8, end: HEAD.length - 1 })
    expect(pieces).toEqual([
      { time: 0, position: HEAD.length },
      { time: 5, position: HEAD.length + 300_000 },
      { time: 10, position: HEAD.length + 500_000 }
    ])
  })

  it('reads a WebM file, whose positions count from the start of its contents', () => {
    const scale = element([0x2a, 0xd7, 0xb1], number(1_000_000, 3))
    const info = element([0x15, 0x49, 0xa9, 0x66], scale)
    const header = element([0x1a, 0x45, 0xdf, 0xa3], [0, 0])
    const init = [...header, 0x18, 0x53, 0x80, 0x67, 0x01, ...number(90_000, 7), ...info]
    const contents = header.length + 12
    const cue = (ms: number, position: number): number[] =>
      element([0xbb], [...element([0xb3], number(ms, 2)), ...element([0xb7], [...element([0xf7], [1]), ...element([0xf1], number(position, 3))])])
    const cues = element([0x1c, 0x53, 0xbb, 0x6b], [...cue(0, 500), ...cue(5005, 40_000)])
    const head = Uint8Array.from([...init, ...cues])
    expect(readPieces(head, { start: 0, end: init.length - 1 }, { start: init.length, end: head.length - 1 })).toEqual([
      { time: 0, position: contents + 500 },
      { time: 5.005, position: contents + 40_000 }
    ])
  })

  it('refuses a file without a list of its pieces', () => {
    expect(() => readPieces(new Uint8Array(64), { start: 0, end: 7 }, { start: 8, end: 63 })).toThrow('no list')
  })

  it('finds the piece that holds a time', () => {
    const pieces = [{ time: 0, position: 10 }, { time: 5, position: 20 }]
    expect([0, 4.9, 5, 99].map((time) => positionAt(pieces, time))).toEqual([10, 10, 20, 20])
  })
})

describe('openFiles', () => {
  it('gives the setup bytes first, then the file from the piece that holds the start time', async () => {
    const asked: string[] = []
    const streams = openFiles({ startTimeMs: 7000, video: track('v'), audio: track('a'), fetch: server(asked) })
    const [setup, ...rest] = await readAll(streams.video)
    expect([...setup ?? []]).toEqual(INIT)
    expect(Buffer.concat(rest).equals(Buffer.from(FILE.slice(HEAD.length + 300_000)))).toBe(true)
    // Ten seconds of a slow format are less than the least a request asks for.
    expect(asked.filter((line) => line.startsWith('v'))).toHaveLength(4)
  })

  it('asks for the start of a file once', async () => {
    const asked: string[] = []
    const video = track('v')
    for (const startTimeMs of [0, 5000]) {
      await readAll(openFiles({ startTimeMs, video, audio: track('a'), fetch: server(asked) }).video)
    }
    expect(asked.filter((line) => line.startsWith('v 0-'))).toHaveLength(1)
  })

  it('tells once that the server refused a file, and asks no more', async () => {
    const asked: string[] = []
    const onError = vi.fn()
    const streams = openFiles({ startTimeMs: 0, video: track('v'), audio: track('a'), fetch: server(asked, () => new Response('', { status: 403 })), onError })
    await Promise.allSettled([readAll(streams.video), readAll(streams.audio)])
    expect(onError).toHaveBeenCalledOnce()
    expect(isLimitError(onError.mock.calls[0]?.[0])).toBe(true)
    expect(asked).toHaveLength(2)
  })

  it('does not take an address that ran out for a refusal', async () => {
    const onError = vi.fn()
    const video = track('v')
    video.file.url += '&expire=1000'
    const streams = openFiles({ startTimeMs: 0, video, audio: track('a'), fetch: server([], (url) => url.searchParams.get('name') === 'v' ? new Response('', { status: 403 }) : undefined), onError })
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const read = readAll(streams.video).catch(() => undefined)
    await vi.advanceTimersByTimeAsync(5000)
    await read
    vi.useRealTimers()
    expect(isLimitError(onError.mock.calls[0]?.[0])).toBe(false)
  })

  it('stays quiet when it is stopped', async () => {
    const onError = vi.fn()
    const streams = openFiles({ startTimeMs: 0, video: track('v'), audio: track('a'), fetch: server([]), onError })
    streams.abort()
    await expect(readAll(streams.video)).rejects.toThrow()
    expect(onError).not.toHaveBeenCalled()
  })

  it('follows a live stream from a little behind its newest piece, both tracks alike', async () => {
    const asked: string[] = []
    const live = (url: URL): Response => {
      const piece = url.searchParams.get('sq')
      if (piece === null) return new Response('x', { headers: { 'x-head-seqnum': '100' } })
      return Number(piece) > 100 ? new Response('', { status: 404 }) : new Response(`piece ${piece}`)
    }
    const only = (name: string): FileTrack => ({ file: { url: `https://rr1.googlevideo.com/videoplayback?name=${name}` }, bitrate: 1000 })
    const streams = openFiles({ video: only('v'), audio: only('a'), fetch: server(asked, live) })
    for (const stream of [streams.video, streams.audio]) {
      const reader = stream.getReader()
      const texts: string[] = []
      for (let i = 0; i < 3; i++) texts.push(new TextDecoder().decode((await reader.read()).value))
      expect(texts).toEqual(['piece 98', 'piece 99', 'piece 100'])
    }
    streams.abort()
    expect(asked.filter((line) => line.endsWith('newest'))).toEqual(['a newest'])
  })
})

describe('a video given as plain files', () => {
  const raw = (itag: number, mimeType: string): Record<string, unknown> => ({
    itag, mimeType, bitrate: 1000, lastModified: '1', contentLength: String(SIZE),
    url: `https://rr1.googlevideo.com/videoplayback?name=${itag}`,
    initRange: { start: '0', end: '7' }, indexRange: { start: '8', end: String(HEAD.length - 1) }
  })

  it('opens through the same call as any other', async () => {
    const input = { videoId: 'dQw4w9WgXcQ', formats: [raw(243, 'video/webm; codecs="vp9"'), raw(251, 'audio/webm; codecs="opus"')] }
    const [videoFormat, audioFormat] = listFormats(input)
    if (!videoFormat || !audioFormat) throw new Error('No formats')
    expect(videoFormat.file).toMatchObject({ init: { start: 0, end: 7 }, size: SIZE })
    const chunks = await readAll(openStream(input, { startTimeMs: 0, videoFormat, audioFormat, fetch: server([]) }).audio)
    expect(Buffer.concat(chunks)).toHaveLength(INIT.length + 600_000)
  })
})
