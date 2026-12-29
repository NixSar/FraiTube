/** The longest wait between two tries to reconnect a stopped video. */
export const RECONNECT_MAX_WAIT_MS = 30_000
/** After this long without trouble, reconnecting starts again with no wait. */
export const RECONNECT_CALM_MS = 60_000

/**
 * How long to wait before a try to reconnect, counted from 0: the first try goes at once, then the
 * waits grow 1, 2, 4, 8 and 16 seconds, and stay at 30 seconds for as long as the video is open.
 */
export function reconnectWaitMs(attempt: number): number {
  if (attempt <= 0) {
    return 0
  }
  return Math.min(RECONNECT_MAX_WAIT_MS, 1000 * 2 ** (attempt - 1))
}

/** A stream that was asked for data and sent none for this long counts as stalled. */
export const STALL_MS = 20_000

/** Follows the data one stream's tracks ask for, to tell when the stream has stalled. */
export interface StallWatch {
  /** A track asks the stream for data. */
  asked(): void
  /** The stream answered a track. */
  answered(): void
  /** A track holds back, with enough buffered or a full buffer. */
  held(): void
  /** A track that held back carries on. */
  released(): void
  /**
   * True once a track has waited STALL_MS for data. A track holding back excuses the wait, since the
   * stream then waits for it, unless `starved`: a track asking for data has none at the playhead.
   */
  stalled(starved: boolean): boolean
}

export function createStallWatch(now: () => number = Date.now): StallWatch {
  let asking = 0
  let holding = 0
  let since = now()
  return {
    asked() {
      if (asking++ === 0) {
        since = now()
      }
    },
    answered() {
      asking -= 1
      since = now()
    },
    held() {
      holding += 1
    },
    released() {
      holding -= 1
      since = now()
    },
    stalled(starved) {
      return asking > 0 && (holding === 0 || starved) && now() - since >= STALL_MS
    }
  }
}

/** A playing video that stands still this long jumps over a small gap in its data. */
export const STUCK_JUMP_MS = 2000
/** A playing video that stands still this long reconnects. YouTube's own waits after a jump take up to about 11 seconds. */
export const STUCK_RECONNECT_MS = 15_000
/** A playing video that stands still this long stops. */
export const STUCK_STOP_MS = 30_000
/** How much longer it gets when data has come for its position, so it can start to move. */
export const STUCK_READY_MS = 2000
/** The widest gap, in seconds, that counts as small. */
const GAP_SECONDS = 1
/** With no more than this left before a gap, in seconds, a video can stand still at it. */
const GAP_EDGE_SECONDS = 0.5
/** The most time one look counts, so a computer that slept does not stop its video on waking. */
const LOOK_LIMIT_MS = 2000

/** Follows a video's playhead, to tell when a video that should play stands still. */
export interface StuckWatch {
  /**
   * Call often with the playhead's time, whether the video should be playing, and whether it has data
   * there. Says what to do about a video that stands still: from STUCK_JUMP_MS on jump a gap, once at
   * STUCK_RECONNECT_MS reconnect, and at STUCK_STOP_MS, or STUCK_READY_MS later with data, stop, after
   * which it counts anew.
   */
  look(time: number, wanted: boolean, hasData: boolean): 'jump' | 'reconnect' | 'stop' | undefined
}

export function createStuckWatch(now: () => number = Date.now): StuckWatch {
  let lastTime: number | undefined
  let lastLook = now()
  let still = 0
  let reconnected = false
  return {
    look(time, wanted, hasData) {
      const passed = now() - lastLook
      lastLook = now()
      if (!wanted || time !== lastTime) {
        lastTime = time
        still = 0
        reconnected = false
        return undefined
      }
      still += Math.min(passed, LOOK_LIMIT_MS)
      if (still >= STUCK_STOP_MS + (hasData ? STUCK_READY_MS : 0)) {
        lastTime = undefined
        return 'stop'
      }
      if (still >= STUCK_RECONNECT_MS && !reconnected) {
        reconnected = true
        return 'reconnect'
      }
      return still >= STUCK_JUMP_MS ? 'jump' : undefined
    }
  }
}

/** Where the data after a small gap at the playhead starts, or undefined when there is no such gap. */
export function gapJump(buffered: readonly (readonly [start: number, end: number])[], playhead: number): number | undefined {
  const gapStart = buffered.find(([start, end]) => start <= playhead && end >= playhead)?.[1] ?? playhead
  if (gapStart > playhead + GAP_EDGE_SECONDS) {
    return undefined
  }
  return buffered.find(([start]) => start > gapStart && start <= gapStart + GAP_SECONDS)?.[0]
}

/**
 * Where a stream must start so that the wanted position gets its data, or undefined when the stream
 * already running serves it: it starts there, or the position is buffered.
 */
export function streamStartFor(wanted: number, runningFrom: number | undefined, buffered: boolean): number | undefined {
  return runningFrom === undefined || (runningFrom !== wanted && !buffered) ? wanted : undefined
}

/** What a source switch sees while it waits for the new stream's data. */
export interface SwitchData {
  /** Both buffers hold data at the position. */
  covers: boolean
  /** Both tracks of the new stream have delivered data. */
  delivered: boolean
  /** The new stream is over. */
  ended: boolean
  /** Why the new stream stopped, when it failed. */
  error: Error | undefined
  /** The position is at the end of the video, where a stream has nothing left to deliver. */
  atEnd: boolean
}

/**
 * Whether a source switch has its data: only once the new stream itself delivered, since data of the
 * old stream may still cover the position. Gives the error of a stream that stopped first.
 */
export function switchDataState(data: SwitchData): 'covered' | 'waiting' | Error {
  if (data.covers && (data.delivered || (data.ended && !data.error && data.atEnd))) {
    return 'covered'
  }
  if (data.ended) {
    return data.error ?? new Error('The stream ended early')
  }
  return 'waiting'
}

/**
 * Where a fresh stream starts so that the buffered data is kept: where the data buffered at the
 * playhead ends in the track that holds least, or at the playhead when a track holds nothing there.
 */
export function resumeStart(playhead: number, bufferedEnds: (number | undefined)[]): number {
  if (bufferedEnds.length === 0 || bufferedEnds.some((end) => end === undefined)) {
    return playhead
  }
  return Math.min(...(bufferedEnds as number[]))
}

/** How far ahead of the picture a new quality joins, in seconds: about as long as its data takes to come. */
export const JOIN_AHEAD_SECONDS = 8
/** Data must be loaded this much further than that, in seconds, so the video never runs out before the join. */
const JOIN_SPARE_SECONDS = 2

/**
 * Where the stream of a new quality starts: a little ahead of the picture while the old quality plays on
 * up to there, or at the picture when the video is paused, near its end, or has too little loaded.
 */
export function joinTime(state: { time: number; loadedTo: number; paused: boolean; durationSeconds: number }): number {
  const join = state.time + JOIN_AHEAD_SECONDS
  const needed = join + JOIN_SPARE_SECONDS
  const playsOn = !state.paused && state.loadedTo >= needed && state.durationSeconds >= needed
  return playsOn ? join : state.time
}

/**
 * Looks every `pollMs` until the data is there ('covered') or the wait is given up ('left'), and says
 * which. Fails with the stream's error when the look gives one.
 */
export async function waitForData(look: () => 'covered' | 'waiting' | 'left' | Error, pollMs: number): Promise<'covered' | 'left'> {
  for (;;) {
    const seen = look()
    if (seen instanceof Error) {
      throw seen
    }
    if (seen !== 'waiting') {
      return seen
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
}
