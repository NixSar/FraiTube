import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachPlayer, type PlayerHandle, type PlayerSource } from '../../packages/player/src/index'

type Range = [start: number, end: number, quality: string]

/**
 * Stands in for the browser's buffer: a chunk is the text "quality init", "quality start end", or
 * "quality part" for one that ends in the middle of a piece, which only the rest of that piece may follow.
 */
class FakeBuffer extends EventTarget {
  updating = false
  unfinished = false
  ranges: Range[] = []

  constructor(public type: string) {
    super()
  }

  get buffered(): { length: number; start(i: number): number; end(i: number): number } {
    const joined: [number, number][] = []
    for (const [start, end] of this.ranges) {
      const last = joined.at(-1)
      if (last && start <= last[1]) {
        last[1] = Math.max(last[1], end)
      } else {
        joined.push([start, end])
      }
    }
    return { length: joined.length, start: (i) => joined[i]![0], end: (i) => joined[i]![1] }
  }

  qualityAt(time: number): string | undefined {
    return this.ranges.find(([start, end]) => start <= time && end > time)?.[2]
  }

  changeType(type: string): void {
    this.type = type
  }

  remove(from: number, to: number): void {
    this.cut(from, to)
    this.finish()
  }

  appendBuffer(data: Uint8Array): void {
    const [quality, start, end] = new TextDecoder().decode(data).split(' ')
    if (start === 'init' && this.unfinished) {
      queueMicrotask(() => this.dispatchEvent(new Event('error')))
      return
    }
    this.unfinished = start === 'part'
    if (start !== 'init' && start !== 'part') {
      this.cut(Number(start), Number(end))
      this.ranges = [...this.ranges, [Number(start), Number(end), quality!] satisfies Range].sort((a, b) => a[0] - b[0])
    }
    this.finish()
  }

  abort(): void {
    this.unfinished = false
  }

  private cut(from: number, to: number): void {
    this.ranges = this.ranges.flatMap(([start, end, quality]) =>
      ([[start, Math.min(end, from), quality], [Math.max(start, to), end, quality]] satisfies Range[]).filter((range) => range[0] < range[1]))
  }

  private finish(): void {
    this.updating = true
    queueMicrotask(() => {
      this.updating = false
      this.dispatchEvent(new Event('updateend'))
    })
  }
}

class FakeMediaSource extends EventTarget {
  static latest: FakeMediaSource
  readyState = 'open'
  duration = 0
  buffers: FakeBuffer[] = []

  constructor() {
    super()
    FakeMediaSource.latest = this
  }

  addSourceBuffer(type: string): FakeBuffer {
    const buffer = new FakeBuffer(type)
    this.buffers.push(buffer)
    return buffer
  }

  endOfStream(): void {
    this.readyState = 'ended'
  }
}

class FakeVideo extends EventTarget {
  src = ''
  paused = false
  private time = 0

  get currentTime(): number {
    return this.time
  }

  set currentTime(time: number) {
    this.time = time
    this.dispatchEvent(new Event('seeking'))
  }

  /** Plays on, which is no seek. */
  playTo(time: number): void {
    this.time = time
  }

  removeAttribute(): void {}
  load(): void {}
}

interface Opened {
  quality: string
  from: number
  aborted: boolean
  /** Sends both tracks their set-up chunk and one chunk of data. */
  send(start: number, end: number): void
  /** Sends both tracks a chunk that ends in the middle of a piece. */
  sendPart(): void
  fail(error: Error): void
}

const opened: Opened[] = []

function sourceOf(quality: string, videoMimeType = 'video/webm', audioTrack?: string): PlayerSource {
  return {
    audioTrack,
    videoMimeType,
    audioMimeType: 'audio/webm',
    durationSeconds: 600,
    open(startTimeMs) {
      const controllers: ReadableStreamDefaultController<ArrayBufferView>[] = []
      const stream = (): ReadableStream<ArrayBufferView> => new ReadableStream({ start: (controller) => { controllers.push(controller) } })
      const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
      let begun = false
      const entry: Opened = {
        quality,
        from: startTimeMs / 1000,
        aborted: false,
        send(start, end) {
          for (const controller of controllers) {
            if (!begun) controller.enqueue(encode(`${quality} init`))
            controller.enqueue(encode(`${quality} ${start} ${end}`))
          }
          begun = true
        },
        sendPart: () => controllers.forEach((controller) => controller.enqueue(encode(`${quality} part`))),
        fail: (error) => controllers.forEach((controller) => controller.error(error))
      }
      opened.push(entry)
      return { video: stream(), audio: stream(), abort: () => { entry.aborted = true } }
    }
  }
}

describe('a quality switch', () => {
  let video: FakeVideo
  let player: PlayerHandle
  let picture: FakeBuffer
  const errors: Error[] = []
  const settle = (): Promise<void> => vi.advanceTimersByTimeAsync(300).then(() => undefined)

  /** Plays 4K at 100 s with data loaded up to the given time. */
  async function playing(loadedTo = 150): Promise<void> {
    player = attachPlayer(video as unknown as HTMLVideoElement, sourceOf('4K'), { startSeconds: 100, onError: (error) => errors.push(error) })
    FakeMediaSource.latest.dispatchEvent(new Event('sourceopen'))
    picture = FakeMediaSource.latest.buffers[0]!
    opened[0]!.send(98, loadedTo)
    await settle()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('MediaSource', FakeMediaSource)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined)
    opened.length = 0
    errors.length = 0
    video = new FakeVideo()
  })

  afterEach(() => {
    player.destroy()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('keeps the old quality loaded until the new one has arrived, a little ahead of the picture', async () => {
    await playing()
    const switched = player.switchSource(sourceOf('1080p'))
    await settle()
    expect(opened.map((entry) => [entry.quality, entry.from])).toEqual([['4K', 100], ['1080p', 108]])
    expect(opened[0]!.aborted).toBe(true)
    expect([100, 110, 149].map((time) => picture.qualityAt(time))).toEqual(['4K', '4K', '4K'])

    video.playTo(105)
    opened[1]!.send(104, 111)
    await settle()
    await switched
    expect(video.currentTime).toBe(105)
    expect(picture.qualityAt(103)).toBe('4K')
    expect(picture.qualityAt(108)).toBe('1080p')
    // The picture changes over at the next full frame of the new data, so the old data reaches past the join.
    expect(picture.qualityAt(117)).toBe('4K')
    // None of the old quality is left further on, so the new stream carries on from its own data.
    expect(picture.qualityAt(130)).toBeUndefined()
    opened[1]!.send(111, 118)
    await settle()
    expect(picture.qualityAt(115)).toBe('1080p')
  })

  it('changes the format only once the new data is there', async () => {
    await playing()
    const switched = player.switchSource(sourceOf('1080p', 'video/mp4'))
    await settle()
    expect(picture.type).toBe('video/webm')
    opened[1]!.send(104, 111)
    await settle()
    await switched
    expect(picture.type).toBe('video/mp4')
  })

  it('starts at the picture when little is loaded ahead, or the video is paused', async () => {
    await playing(105)
    void player.switchSource(sourceOf('1080p'))
    await settle()
    expect(opened[1]!.from).toBe(100)
    opened[1]!.send(98, 160)
    await settle()
    video.paused = true
    void player.switchSource(sourceOf('1440p'))
    await settle()
    expect(opened[2]!.from).toBe(100)
  })

  it('takes the last of two choices, without waiting for the first', async () => {
    await playing()
    const first = player.switchSource(sourceOf('1080p'))
    await settle()
    const second = player.switchSource(sourceOf('1440p'))
    await settle()
    await first
    expect(opened[1]!.aborted).toBe(true)
    expect(opened[2]!.quality).toBe('1440p')
    opened[2]!.send(104, 111)
    await settle()
    await second
    expect(picture.qualityAt(109)).toBe('1440p')
  })

  it('follows a jump to a position the new stream does not reach', async () => {
    await playing()
    const switched = player.switchSource(sourceOf('1080p'))
    await settle()
    video.currentTime = 400
    await settle()
    expect(opened.at(-1)).toMatchObject({ quality: '1080p', from: 400 })
    opened.at(-1)!.send(398, 405)
    await settle()
    await switched
    expect(video.currentTime).toBe(400)
    expect(picture.qualityAt(400)).toBe('1080p')
  })

  it('plays on after a jump that stops a stream in the middle of a piece', async () => {
    await playing()
    opened[0]!.sendPart()
    await settle()
    video.currentTime = 400
    await settle()
    opened[1]!.send(398, 405)
    await settle()
    expect(errors).toEqual([])
    expect(picture.qualityAt(400)).toBe('4K')
  })

  it('lets the data of a jump arrive first, so the video plays before it changes quality', async () => {
    await playing()
    video.currentTime = 400
    await settle()
    const switched = player.switchSource(sourceOf('1080p'))
    await settle()
    expect(opened).toHaveLength(2)
    expect(opened[1]).toMatchObject({ quality: '4K', from: 400, aborted: false })
    opened[1]!.send(398, 440)
    await settle()
    expect(opened[2]).toMatchObject({ quality: '1080p', from: 408 })
    opened[2]!.send(404, 411)
    await settle()
    await switched
    expect(picture.qualityAt(400)).toBe('4K')
    expect(picture.qualityAt(409)).toBe('1080p')
  })

  it('switches at once when the data of a jump fails to come', async () => {
    await playing()
    video.currentTime = 400
    await settle()
    void player.switchSource(sourceOf('1080p'))
    await settle()
    opened[1]!.fail(new Error('lost'))
    await settle()
    expect(opened[2]).toMatchObject({ quality: '1080p', from: 400 })
  })

  it('keeps the new stream on a short jump inside what is loaded', async () => {
    await playing()
    const switched = player.switchSource(sourceOf('1080p'))
    await settle()
    video.currentTime = 105
    await settle()
    expect(opened).toHaveLength(2)
    opened[1]!.send(104, 111)
    await settle()
    await switched
    expect(video.currentTime).toBe(105)
  })

  it('still changes over after the new stream failed and the player reconnected', async () => {
    await playing()
    const switched = player.switchSource(sourceOf('1080p')).catch((error: Error) => error.message)
    await settle()
    opened[1]!.fail(new Error('lost'))
    await settle()
    expect(await switched).toBe('lost')
    expect(picture.qualityAt(140)).toBe('4K')

    const resumed = player.resumeSource(sourceOf('1080p'))
    await settle()
    expect(opened[2]!.from).toBe(108)
    opened[2]!.send(104, 111)
    await settle()
    await resumed
    expect(picture.qualityAt(109)).toBe('1080p')
    expect(picture.qualityAt(140)).toBeUndefined()
  })

  it('leaves a plain reconnect as it is: it carries on where the loaded data ends', async () => {
    await playing()
    void player.resumeSource(sourceOf('4K'))
    await settle()
    expect(opened[1]!.from).toBe(150)
    expect(picture.qualityAt(149)).toBe('4K')
  })
})

describe('a language switch', () => {
  let video: FakeVideo
  let player: PlayerHandle
  let sound: FakeBuffer
  const settle = (): Promise<void> => vi.advanceTimersByTimeAsync(300).then(() => undefined)
  const german = (): PlayerSource => sourceOf('German', 'video/webm', 'de.3')

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.stubGlobal('MediaSource', FakeMediaSource)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined)
    opened.length = 0
    video = new FakeVideo()
    player = attachPlayer(video as unknown as HTMLVideoElement, sourceOf('English', 'video/webm', 'en.4'), { startSeconds: 100 })
    FakeMediaSource.latest.dispatchEvent(new Event('sourceopen'))
    sound = FakeMediaSource.latest.buffers[1]!
    opened[0]!.send(98, 150)
    await settle()
    video.playTo(130)
  })

  afterEach(() => {
    player.destroy()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  /** Switches to German at 130 s, which joins at 138 s. */
  async function switchToGerman(): Promise<void> {
    const switched = player.switchSource(german())
    await settle()
    expect(opened[1]).toMatchObject({ quality: 'German', from: 138 })
    opened[1]!.send(135, 160)
    await settle()
    await switched
  }

  it('fetches the new language for a jump back to where the old one is still loaded', async () => {
    await switchToGerman()
    expect(sound.qualityAt(110)).toBe('English')
    video.currentTime = 110
    await settle()
    expect(opened.at(-1)).toMatchObject({ quality: 'German', from: 110 })
    opened.at(-1)!.send(108, 120)
    await settle()
    expect(sound.qualityAt(110)).toBe('German')
    expect(sound.ranges.some(([, , language]) => language === 'English')).toBe(false)
  })

  it('fetches the new language for a jump back while the old one plays on', async () => {
    await switchToGerman()
    // Over a minute is loaded, so the stream waits for room.
    opened[1]!.send(160, 260)
    await settle()
    video.currentTime = 110
    await vi.advanceTimersByTimeAsync(20)
    expect(sound.qualityAt(110)).toBeUndefined()
    // The picture is fetched again too, or its data would wait and hold up the sound.
    expect(FakeMediaSource.latest.buffers[0]!.qualityAt(110)).toBeUndefined()
    video.playTo(110.2)
    await settle()
    expect(opened).toHaveLength(3)
    expect(opened[2]).toMatchObject({ quality: 'German', from: 110 })
    opened[2]!.send(108, 120)
    await settle()
    expect(sound.qualityAt(110.2)).toBe('German')
  })

  it('starts the new language where the video is when stopping the old stream took a while', async () => {
    await switchToGerman()
    video.currentTime = 110
    video.playTo(110.2)
    await settle()
    expect(opened.at(-1)).toMatchObject({ quality: 'German', from: 110.2 })
    expect(sound.ranges.some(([, , language]) => language === 'English')).toBe(false)
  })

  it('starts one stream only for several jumps in a row', async () => {
    await switchToGerman()
    video.currentTime = 105
    video.currentTime = 110
    video.currentTime = 115
    await settle()
    expect(opened).toHaveLength(3)
    expect(opened[2]).toMatchObject({ quality: 'German', from: 115 })
  })

  it('keeps a stream running when a jump back is followed by one into the new language', async () => {
    await switchToGerman()
    video.currentTime = 110
    video.currentTime = 150
    await settle()
    expect(opened).toHaveLength(3)
    expect(opened[2]).toMatchObject({ quality: 'German', from: 150, aborted: false })
  })

  it('leaves a jump inside the new language alone', async () => {
    await switchToGerman()
    video.currentTime = 150
    await settle()
    expect(opened).toHaveLength(2)
  })

  it('still knows the old language after a quality change', async () => {
    await switchToGerman()
    video.playTo(140)
    const switched = player.switchSource(sourceOf('German-720p', 'video/webm', 'de.3'))
    await settle()
    opened[2]!.send(146, 165)
    await settle()
    await switched
    video.currentTime = 110
    await settle()
    expect(opened.at(-1)).toMatchObject({ quality: 'German-720p', from: 110 })
  })

  it('starts the new language at a jump back made while it is on its way', async () => {
    const switched = player.switchSource(german())
    await settle()
    video.currentTime = 105
    await settle()
    expect(opened.at(-1)).toMatchObject({ quality: 'German', from: 113 })
    opened.at(-1)!.send(111, 118)
    await settle()
    await switched
    expect(sound.qualityAt(114)).toBe('German')
  })

  it('still changes the language after its stream failed and the player reconnected', async () => {
    const switched = player.switchSource(german()).catch((error: Error) => error.message)
    await settle()
    opened[1]!.fail(new Error('lost'))
    await settle()
    expect(await switched).toBe('lost')
    const resumed = player.resumeSource(german())
    await settle()
    opened[2]!.send(135, 160)
    await settle()
    await resumed
    video.currentTime = 110
    await settle()
    expect(opened.at(-1)).toMatchObject({ quality: 'German', from: 110 })
  })
})
