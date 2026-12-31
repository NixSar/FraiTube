/**
 * A small Media Source Extensions player. It knows nothing about YouTube: a source opens
 * a pair of byte streams (video and audio) from a start time, and the player buffers them.
 */

import { firstCoveredTime } from './live'
import { createStallWatch, joinTime, resumeStart, streamStartFor, switchDataState, waitForData, type StallWatch } from './recovery'

export interface TrackStreams {
  video: ReadableStream<ArrayBufferView>
  audio: ReadableStream<ArrayBufferView>
  abort(): void
}

export interface PlayerSource {
  videoMimeType: string
  audioMimeType: string
  durationSeconds: number
  /** Which language is heard. After a switch to another one, no jump plays what is left of the old one. */
  audioTrack?: string
  /**
   * A live stream: it opens at the live edge whatever the start time, its data carries the stream's own
   * times, and the playhead moves to wherever its data starts. Seeking outside the buffered data does nothing.
   */
  live?: boolean
  open(startTimeMs: number): TrackStreams
}

export interface PlayerOptions {
  /** Where playback starts, in seconds. */
  startSeconds?: number
  /** Seconds to keep buffered ahead of the playhead. */
  bufferAheadSeconds?: number
  onError?: (error: Error) => void
}

export interface PlayerHandle {
  /**
   * Carries on with another source, for example another quality. The video plays on through what is
   * buffered until the new data arrives and takes its place. Resolves once it has, or once another
   * switch takes over from this one. The element and its fullscreen state stay as they are.
   */
  switchSource(source: PlayerSource): Promise<void>
  /**
   * Carries on with fresh streaming data and keeps what is buffered: the new stream starts where the
   * buffered data ends, and the video plays on through that data meanwhile. Resolves once the new
   * stream has delivered. A source of other formats, or after a switch whose data never came, switches
   * as `switchSource` does.
   */
  resumeSource(source: PlayerSource): Promise<void>
  /** Ends the running streams and any switch that waits for them, and keeps the picture and what is buffered. */
  halt(): void
  destroy(): void
}

const POLL_MS = 250
const KEEP_BEHIND_SECONDS = 10
const COVERAGE_POLL_MS = 50
/**
 * New data leaves this much of the old data, in seconds, where it joins. The picture can only change over at
 * a full frame of the new data, which comes at the latest where YouTube's next piece of about 7 seconds starts.
 */
const KEEP_OLD_SECONDS = 10
const STALL_CHECK_MS = 1000
/** This close to its end, a video has nothing left for a stream to deliver. */
const END_SECONDS = 2

interface Run {
  cancelled: boolean
  startSeconds: number
  streams: TrackStreams
  readers: ReadableStreamDefaultReader<ArrayBufferView>[]
  done: Promise<unknown>
  /** Tells when the streams were asked for data and sent none for too long. */
  watch: StallWatch
  /** The buffers whose tracks are asking the streams for data. */
  asking: Set<SourceBuffer>
  /** The buffers that got data from these streams. */
  delivered: Set<SourceBuffer>
  /** The buffers still hold another source's data, which this run's data replaces when it arrives. */
  replaces: boolean
  /** Ends the waits of tracks that hold back while enough is buffered. */
  waits: Set<() => void>
  /** Why the streams stopped, when they failed. */
  error?: Error
}

/** A source switch waiting for its data. */
interface SwitchWait {
  /** The position sought to since it began waiting. */
  soughtTo?: number
  /** Another switch takes over from this one. */
  replaced?: boolean
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Waits the given time, or until the run is over. */
function delayIn(current: Run, ms: number): Promise<void> {
  if (current.cancelled) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const end = (): void => {
      clearTimeout(timer)
      current.waits.delete(end)
      resolve()
    }
    const timer = setTimeout(end, ms)
    current.waits.add(end)
  })
}

function bufferedAhead(buffer: SourceBuffer, time: number): number {
  const ranges = buffer.buffered
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= time + 0.5 && ranges.end(i) >= time) {
      return ranges.end(i) - time
    }
  }
  return 0
}

function isBuffered(buffer: SourceBuffer, time: number): boolean {
  return bufferedAhead(buffer, time) > 0
}

function waitForUpdate(buffer: SourceBuffer, start: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const onEnd = (): void => {
      buffer.removeEventListener('error', onError)
      resolve()
    }
    const onError = (): void => {
      buffer.removeEventListener('updateend', onEnd)
      reject(new Error('The media buffer rejected data'))
    }
    buffer.addEventListener('updateend', onEnd, { once: true })
    buffer.addEventListener('error', onError, { once: true })
    try {
      start()
    } catch (error) {
      buffer.removeEventListener('updateend', onEnd)
      buffer.removeEventListener('error', onError)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

export function attachPlayer(video: HTMLVideoElement, initialSource: PlayerSource, options: PlayerOptions = {}): PlayerHandle {
  let source = initialSource
  const aheadSeconds = options.bufferAheadSeconds ?? 60
  const mediaSource = new MediaSource()
  const objectUrl = URL.createObjectURL(mediaSource)
  let videoBuffer: SourceBuffer | undefined
  let audioBuffer: SourceBuffer | undefined
  let run: Run | undefined
  let destroyed = false
  let restart: Promise<void> = Promise.resolve()
  let switchWait: SwitchWait | undefined
  let latestSwitch = 0
  let latestSeek = 0
  /** True from a switch to another source until its data has taken the place of the old source's. */
  let stale = false
  /** The language of the sound in the buffer, and up to where, in seconds, an older language is left in front of it. */
  let heardTrack = initialSource.audioTrack
  let oldSoundEnd = 0
  /** The format each buffer is set to. */
  const types = new Map<SourceBuffer, string>()

  function report(error: unknown): void {
    if (!destroyed) {
      options.onError?.(error instanceof Error ? error : new Error(String(error)))
    }
  }

  async function append(buffer: SourceBuffer, data: ArrayBufferView, current: Run): Promise<void> {
    const chunk = data as ArrayBufferView<ArrayBuffer>
    for (;;) {
      try {
        await waitForUpdate(buffer, () => buffer.appendBuffer(chunk))
        return
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'QuotaExceededError') || current.cancelled) {
          throw error
        }
        // The buffer is full: drop what is well behind the playhead, then wait for playback to catch up.
        current.watch.held()
        try {
          const end = video.currentTime - KEEP_BEHIND_SECONDS
          if (end > 0) {
            await waitForUpdate(buffer, () => buffer.remove(0, end))
          }
          await delayIn(current, 1000)
        } finally {
          current.watch.released()
        }
      }
    }
  }

  /** Drops the old source's data from a little after where the run's data joins. The rest is written over. */
  async function makeRoom(buffer: SourceBuffer, current: Run): Promise<void> {
    const from = Math.max(current.startSeconds, video.currentTime) + KEEP_OLD_SECONDS
    const ranges = buffer.buffered
    if (ranges.length > 0 && ranges.end(ranges.length - 1) > from) {
      await waitForUpdate(buffer, () => buffer.remove(from, Infinity))
    }
  }

  async function pump(reader: ReadableStreamDefaultReader<ArrayBufferView>, buffer: SourceBuffer, mimeType: string, current: Run): Promise<void> {
    let replacing = current.replaces
    // The first chunk of a stream only sets up its format, so data to replace stays until the next one is there.
    let setup: ArrayBufferView | undefined
    while (!current.cancelled) {
      if (!replacing && bufferedAhead(buffer, video.currentTime) >= aheadSeconds) {
        current.watch.held()
        try {
          while (!current.cancelled && bufferedAhead(buffer, video.currentTime) >= aheadSeconds) {
            await delayIn(current, POLL_MS)
          }
        } finally {
          current.watch.released()
        }
      }
      if (current.cancelled) {
        return
      }
      current.watch.asked()
      current.asking.add(buffer)
      let result: ReadableStreamReadResult<ArrayBufferView>
      try {
        result = await reader.read()
      } finally {
        current.asking.delete(buffer)
        current.watch.answered()
      }
      const { value, done } = result
      if (done || current.cancelled) {
        return
      }
      if (replacing && !setup) {
        setup = value
        continue
      }
      if (types.get(buffer) !== mimeType) {
        buffer.changeType(mimeType)
        types.set(buffer, mimeType)
      }
      if (setup) {
        await makeRoom(buffer, current)
        await append(buffer, setup, current)
        setup = undefined
        replacing = false
      }
      await append(buffer, value, current)
      current.delivered.add(buffer)
      if (run === current && current.delivered.size === current.readers.length) {
        stale = false
        if (heardTrack !== source.audioTrack) {
          heardTrack = source.audioTrack
          oldSoundEnd = current.startSeconds
        }
      }
    }
  }

  function start(timeSeconds: number): void {
    if (!videoBuffer || !audioBuffer) {
      return
    }
    const streams = source.open(Math.round(timeSeconds * 1000))
    const readers = [streams.video.getReader(), streams.audio.getReader()]
    const watch = createStallWatch()
    const current: Run = { cancelled: false, startSeconds: timeSeconds, streams, readers, done: Promise.resolve(), watch, asking: new Set(), delivered: new Set(), replaces: stale, waits: new Set() }
    const stallTimer = setInterval(() => {
      const starved = [...current.asking].some((buffer) => bufferedAhead(buffer, video.currentTime) === 0)
      if (watch.stalled(starved)) {
        failStalled(current)
      }
    }, STALL_CHECK_MS)
    const [videoReader, audioReader] = readers as [ReadableStreamDefaultReader<ArrayBufferView>, ReadableStreamDefaultReader<ArrayBufferView>]

    current.done = Promise.all([pump(videoReader, videoBuffer, source.videoMimeType, current), pump(audioReader, audioBuffer, source.audioMimeType, current)])
      .then(() => {
        if (!current.cancelled && mediaSource.readyState === 'open' && !videoBuffer?.updating && !audioBuffer?.updating) {
          mediaSource.endOfStream()
        }
      })
      .catch((error: unknown) => {
        if (!current.cancelled) {
          current.error = error instanceof Error ? error : new Error(String(error))
          report(error)
        }
      })
      .finally(() => clearInterval(stallTimer))
    run = current
  }

  /** Ends the run's streams, so its pumps stop. */
  function cancel(current: Run): void {
    current.cancelled = true
    for (const end of current.waits) {
      end()
    }
    for (const reader of current.readers) {
      void reader.cancel().catch(() => undefined)
    }
    current.streams.abort()
  }

  /** Ends a run whose streams sent no data for too long, and reports it. */
  function failStalled(current: Run): void {
    if (current.cancelled) {
      return
    }
    current.error = new Error('The video server sent no data')
    cancel(current)
    report(current.error)
  }

  async function stop(): Promise<void> {
    const current = run
    run = undefined
    if (!current) {
      return
    }
    cancel(current)
    await current.done
    // The last data may end in the middle of a piece, which no other stream's data can follow.
    for (const buffer of [videoBuffer, audioBuffer]) {
      if (buffer && !buffer.updating && mediaSource.readyState === 'open') {
        buffer.abort()
      }
    }
  }

  /**
   * Removes what is left of an older language, when the position lies in it. The picture goes with it: a
   * picture loaded far ahead takes no data, and the stream sends no sound while the picture's data waits.
   */
  async function dropOldSound(time: number): Promise<void> {
    const end = oldSoundEnd
    if (videoBuffer && audioBuffer && time < end) {
      for (const buffer of [audioBuffer, videoBuffer]) {
        await waitForUpdate(buffer, () => buffer.remove(0, end))
      }
      oldSoundEnd = 0
    }
  }

  function onSeeking(): void {
    const time = video.currentTime
    // A source switch waiting for its data carries on from here instead.
    if (switchWait) {
      switchWait.soughtTo = time
      return
    }
    // The stream already running starts exactly here, for example right after a quality switch.
    if (run && run.startSeconds === time) {
      return
    }
    const oldSound = time < oldSoundEnd
    if (source.live || (!oldSound && videoBuffer && audioBuffer && isBuffered(videoBuffer, time) && isBuffered(audioBuffer, time))) {
      return
    }
    // Restarts are chained so rapid seeks never run two streams at once; only the latest seek starts one.
    // The video may have played on through an older language meanwhile, so the stream starts where it is then.
    const own = ++latestSeek
    restart = restart.then(async () => {
      await stop()
      if (!destroyed && own === latestSeek) {
        await dropOldSound(video.currentTime)
        start(video.currentTime)
      }
    }).catch(report)
  }

  /** True when the buffer holds data at the exact time. */
  function covers(buffer: SourceBuffer, time: number): boolean {
    const ranges = buffer.buffered
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= time && ranges.end(i) > time) {
        return true
      }
    }
    return false
  }

  /** True when both buffers hold data at the exact time. */
  function bothCover(time: number): boolean {
    return videoBuffer !== undefined && audioBuffer !== undefined && covers(videoBuffer, time) && covers(audioBuffer, time)
  }

  /**
   * Waits until the run has delivered and `ready` agrees, or the wait is given up: the run is over, or
   * `left` says so. Fails with the stream's own error when it ends before that.
   */
  async function waitForDelivery(time: number, current: Run, ready: () => boolean, left: () => boolean): Promise<void> {
    let ended = false
    void current.done.then(() => {
      ended = true
    })
    await waitForData(() => {
      if (destroyed || run !== current || left()) {
        return 'left'
      }
      return switchDataState({
        covers: ready(),
        delivered: current.delivered.size === current.readers.length,
        ended,
        error: current.error,
        atEnd: source.durationSeconds > 0 && time >= source.durationSeconds - END_SECONDS
      })
    }, COVERAGE_POLL_MS)
  }

  /** Where the data buffered at the playhead ends in the buffer, or undefined when it holds none there. */
  function bufferedEndAt(buffer: SourceBuffer, time: number): number | undefined {
    const ahead = bufferedAhead(buffer, time)
    return ahead > 0 ? time + ahead : undefined
  }

  /**
   * Moves the playhead of a live stream to where the running stream's data starts, at or after `from`,
   * once both buffers hold it. Fails with the stream's own error when it ends before that.
   */
  async function moveToLiveData(from: number, current: Run): Promise<void> {
    let ended = false
    void current.done.then(() => {
      ended = true
    })
    while (!destroyed && run === current) {
      const time = videoBuffer && audioBuffer ? firstCoveredTime([videoBuffer.buffered, audioBuffer.buffered], from) : undefined
      if (time !== undefined) {
        if (video.currentTime !== time) {
          video.currentTime = time
        }
        return
      }
      if (ended) {
        throw current.error ?? new Error('The stream ended early')
      }
      await delay(COVERAGE_POLL_MS)
    }
  }

  /** Up to where both buffers hold data from the given time on: that time itself when one holds none there. */
  function playableEnd(time: number): number {
    return resumeStart(time, [videoBuffer, audioBuffer].map((buffer) => buffer && bufferedEndAt(buffer, time)))
  }

  /**
   * With nothing to play at the picture yet, right after a jump or at the start, waits for the running
   * stream's data. A switch that ended that stream would have to wait for its own data from the beginning.
   */
  async function letArrive(wait: SwitchWait): Promise<void> {
    const current = run
    if (!current || current.error || stale || video.paused || bothCover(video.currentTime)) {
      return
    }
    // A stream that fails is reported on its own, and the switch goes ahead.
    await waitForDelivery(current.startSeconds, current, () => true, () => wait.replaced === true || wait.soughtTo !== undefined).catch(() => undefined)
    wait.soughtTo = undefined
  }

  /** Lets the running source's data take the place of the old one's, which plays on until it arrives. */
  async function changeOver(wait: SwitchWait): Promise<void> {
    let time = video.currentTime
    while (!destroyed && !wait.replaced) {
      start(joinTime({ time, loadedTo: playableEnd(time), paused: video.paused, durationSeconds: source.durationSeconds }))
      const current = run
      if (!current) {
        return
      }
      // A jump inside the old data that still leads up to the new data changes nothing.
      const jumpedAway = (): boolean => {
        const to = wait.soughtTo
        // A jump back would play the old language for long.
        const oldSound = to !== undefined && to < time && heardTrack !== source.audioTrack
        return to !== undefined && (oldSound || to > current.startSeconds || playableEnd(to) < current.startSeconds)
      }
      await waitForDelivery(current.startSeconds, current, () => true, () => wait.replaced === true || jumpedAway())
      if (wait.soughtTo === undefined || !jumpedAway() || run !== current) {
        return
      }
      time = wait.soughtTo
      wait.soughtTo = undefined
      await stop()
    }
  }

  /** Carries on where the buffered data ends, and at any position sought to while the data is on its way. */
  async function carryOn(wait: SwitchWait): Promise<void> {
    let target = playableEnd(video.currentTime)
    let sought = false
    for (;;) {
      if (wait.soughtTo !== undefined) {
        target = wait.soughtTo
        wait.soughtTo = undefined
        sought = true
      }
      const from = streamStartFor(target, run?.startSeconds, bothCover(target))
      if (from !== undefined) {
        await stop()
        if (destroyed) {
          return
        }
        start(from)
      }
      const current = run
      if (!current) {
        return
      }
      await waitForDelivery(target, current, () => bothCover(target), () => wait.soughtTo !== undefined)
      if (wait.soughtTo === undefined) {
        // The playhead may have run on past the old data while the new data was on its way.
        if (sought && !destroyed && run === current && video.currentTime !== target) {
          video.currentTime = target
        }
        return
      }
    }
  }

  /** Moves to another source. With `keep`, a source of the same formats carries on after what is buffered. */
  async function switchTo(next: PlayerSource, keep: boolean): Promise<void> {
    const previous = source
    source = next
    // Before the media source opens, the new source is simply the one it opens with.
    if (!videoBuffer || !audioBuffer || destroyed) {
      return
    }
    const wait: SwitchWait = {}
    // A live stream does not seek.
    switchWait = next.live ? undefined : wait
    try {
      if (!next.live && !keep) {
        await letArrive(wait)
      }
      await stop()
      if (destroyed) {
        return
      }
      if (next.live) {
        // A live stream carries on from its live edge, so none of the old data is kept.
        for (const buffer of [videoBuffer, audioBuffer]) {
          if (buffer.buffered.length > 0) {
            await waitForUpdate(buffer, () => buffer.remove(0, Infinity))
          }
        }
        start(video.currentTime)
        if (run) {
          await moveToLiveData(0, run)
        }
      } else if (keep && !stale && previous.videoMimeType === next.videoMimeType && previous.audioMimeType === next.audioMimeType) {
        await carryOn(wait)
      } else {
        stale = true
        await changeOver(wait)
      }
    } finally {
      if (switchWait === wait) {
        switchWait = undefined
      }
    }
  }

  mediaSource.addEventListener('sourceopen', () => {
    try {
      if (source.durationSeconds > 0 && !source.live) {
        mediaSource.duration = source.durationSeconds
      }
      videoBuffer = mediaSource.addSourceBuffer(source.videoMimeType)
      audioBuffer = mediaSource.addSourceBuffer(source.audioMimeType)
      types.set(videoBuffer, source.videoMimeType).set(audioBuffer, source.audioMimeType)
      if (source.live) {
        start(0)
        if (run) {
          restart = moveToLiveData(0, run).catch(report)
        }
        return
      }
      const startSeconds = options.startSeconds ?? 0
      start(startSeconds)
      if (startSeconds > 0) {
        video.currentTime = startSeconds
      }
    } catch (error) {
      report(error)
    }
  }, { once: true })

  video.addEventListener('seeking', onSeeking)
  video.src = objectUrl

  return {
    switchSource(next) {
      const own = ++latestSwitch
      if (switchWait) {
        switchWait.replaced = true
      }
      // Queued behind any seek restart, so two streams never run at once. Only the latest switch runs.
      const switched = restart.then(() => (own === latestSwitch ? switchTo(next, false) : undefined))
      // The caller handles a failed switch; the queue itself carries on.
      restart = switched.catch(() => undefined)
      return switched
    },
    resumeSource(next) {
      const resumed = restart.then(() => switchTo(next, true))
      restart = resumed.catch(() => undefined)
      return resumed
    },
    halt() {
      void stop()
    },
    destroy() {
      destroyed = true
      video.removeEventListener('seeking', onSeeking)
      void stop()
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(objectUrl)
    }
  }
}

export * from './live'
export * from './subtitles'
export * from './volume'
export * from './recovery'
export * from './timeline'
