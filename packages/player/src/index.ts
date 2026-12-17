/**
 * A small Media Source Extensions player. It knows nothing about YouTube: a source opens
 * a pair of byte streams (video and audio) from a start time, and the player buffers them.
 */

import { firstCoveredTime } from './live'
import { createStallWatch, resumeStart, streamStartFor, switchDataState, waitForData, type StallWatch } from './recovery'

export interface TrackStreams {
  video: ReadableStream<ArrayBufferView>
  audio: ReadableStream<ArrayBufferView>
  abort(): void
}

export interface PlayerSource {
  videoMimeType: string
  audioMimeType: string
  durationSeconds: number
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
   * Carries on with another source, for example another quality or fresh streaming data, at exactly
   * the given position (the current one when left out). Resolves once the new data covers that position
   * and the playhead is on it. The element, its last picture and its fullscreen state stay as they are.
   */
  switchSource(source: PlayerSource, atSeconds?: number): Promise<void>
  /**
   * Carries on with fresh streaming data and keeps what is buffered: the new stream starts where the
   * buffered data ends, and the video plays on through that data meanwhile. Resolves once the new
   * stream has delivered. A source of other formats, or a live one, switches at the current position.
   */
  resumeSource(source: PlayerSource): Promise<void>
  /** Ends the running streams and any switch that waits for them, and keeps the picture and what is buffered. */
  halt(): void
  destroy(): void
}

const POLL_MS = 250
const KEEP_BEHIND_SECONDS = 10
const COVERAGE_POLL_MS = 50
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
  /** Why the streams stopped, when they failed. */
  error?: Error
}

/** A source switch waiting for its data, and the position sought to since it began waiting. */
interface SwitchWait {
  soughtTo?: number
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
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
          await delay(1000)
        } finally {
          current.watch.released()
        }
      }
    }
  }

  async function pump(reader: ReadableStreamDefaultReader<ArrayBufferView>, buffer: SourceBuffer, current: Run): Promise<void> {
    while (!current.cancelled) {
      if (bufferedAhead(buffer, video.currentTime) >= aheadSeconds) {
        current.watch.held()
        try {
          while (!current.cancelled && bufferedAhead(buffer, video.currentTime) >= aheadSeconds) {
            await delay(POLL_MS)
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
      await append(buffer, value, current)
      current.delivered.add(buffer)
    }
  }

  function start(timeSeconds: number): void {
    if (!videoBuffer || !audioBuffer) {
      return
    }
    const streams = source.open(Math.round(timeSeconds * 1000))
    const readers = [streams.video.getReader(), streams.audio.getReader()]
    const watch = createStallWatch()
    const current: Run = { cancelled: false, startSeconds: timeSeconds, streams, readers, done: Promise.resolve(), watch, asking: new Set(), delivered: new Set() }
    const stallTimer = setInterval(() => {
      const starved = [...current.asking].some((buffer) => bufferedAhead(buffer, video.currentTime) === 0)
      if (watch.stalled(starved)) {
        failStalled(current)
      }
    }, STALL_CHECK_MS)
    const [videoReader, audioReader] = readers as [ReadableStreamDefaultReader<ArrayBufferView>, ReadableStreamDefaultReader<ArrayBufferView>]

    current.done = Promise.all([pump(videoReader, videoBuffer, current), pump(audioReader, audioBuffer, current)])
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
    if (source.live || (videoBuffer && audioBuffer && isBuffered(videoBuffer, time) && isBuffered(audioBuffer, time))) {
      return
    }
    // Restarts are chained so rapid seeks never run two streams at once; only the latest seek starts one.
    const target = time
    restart = restart.then(async () => {
      await stop()
      if (!destroyed && video.currentTime === target) {
        start(target)
      }
    }).catch(report)
  }

  /** Drops what is buffered from the given time on, switching the buffer to another format if needed. */
  async function trimForSwitch(buffer: SourceBuffer, fromMimeType: string, toMimeType: string, time: number): Promise<void> {
    if (fromMimeType !== toMimeType) {
      buffer.changeType(toMimeType)
    }
    const ranges = buffer.buffered
    if (ranges.length > 0 && ranges.end(ranges.length - 1) > time) {
      await waitForUpdate(buffer, () => buffer.remove(time, Infinity))
    }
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
   * Waits until the run has delivered and both buffers hold data at the time, or the wait is given up:
   * the run is over, or `left` says so. Fails with the stream's own error when it ends before that.
   */
  async function waitForCoverage(time: number, current: Run, left: () => boolean): Promise<void> {
    let ended = false
    void current.done.then(() => {
      ended = true
    })
    await waitForData(() => {
      if (destroyed || run !== current || left()) {
        return 'left'
      }
      return switchDataState({
        covers: bothCover(time),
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

  /**
   * Moves to another source at the given position. With `keep`, and a source of the same formats, what
   * is buffered stays: the stream starts where that data ends and the playhead is left alone.
   */
  async function switchTo(next: PlayerSource, time: number, keep = false): Promise<void> {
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
      await stop()
      if (destroyed) {
        return
      }
      const keeping = keep && !next.live && previous.videoMimeType === next.videoMimeType && previous.audioMimeType === next.audioMimeType
      if (!keeping) {
        // A live stream carries on from its live edge, so none of the old data is kept.
        const keepUntil = next.live ? 0 : time
        await trimForSwitch(videoBuffer, previous.videoMimeType, next.videoMimeType, keepUntil)
        await trimForSwitch(audioBuffer, previous.audioMimeType, next.audioMimeType, keepUntil)
      }
      if (next.live) {
        start(time)
        if (run) {
          await moveToLiveData(0, run)
        }
        return
      }
      // A seek made while the data is on its way moves the wait, and the stream when needed, to its position.
      let target = keeping ? resumeStart(time, [bufferedEndAt(videoBuffer, time), bufferedEndAt(audioBuffer, time)]) : time
      // The playhead is put on the position the data was awaited at, unless the buffered data is kept.
      let placePlayhead = !keeping
      for (;;) {
        if (wait.soughtTo !== undefined) {
          target = wait.soughtTo
          wait.soughtTo = undefined
          placePlayhead = true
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
        await waitForCoverage(target, current, () => wait.soughtTo !== undefined)
        if (wait.soughtTo === undefined) {
          // The playhead may have run on past the old data while the new data was on its way.
          if (placePlayhead && !destroyed && run === current && video.currentTime !== target) {
            video.currentTime = target
          }
          return
        }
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
    switchSource(next, atSeconds) {
      const time = atSeconds ?? video.currentTime
      // Queued behind any seek restart, so two streams never run at once.
      const switched = restart.then(() => switchTo(next, time))
      // The caller handles a failed switch; the queue itself carries on.
      restart = switched.catch(() => undefined)
      return switched
    },
    resumeSource(next) {
      const resumed = restart.then(() => switchTo(next, video.currentTime, true))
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
