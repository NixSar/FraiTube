import { describe, expect, it } from 'vitest'
import {
  createStallWatch,
  RECONNECT_CALM_MS,
  RECONNECT_MAX_WAIT_MS,
  reconnectWaitMs,
  resumeStart,
  STALL_MS,
  streamStartFor,
  switchDataState,
  waitForData
} from '../../packages/player/src/recovery'

describe('reconnectWaitMs', () => {
  it('tries at once, then waits 1, 2, 4, 8 and 16 seconds, then 30 seconds every time', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 50].map(reconnectWaitMs)).toEqual([0, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000])
    expect(RECONNECT_MAX_WAIT_MS).toBe(30_000)
  })

  it('starts again with no wait after a minute without trouble', () => {
    expect(RECONNECT_CALM_MS).toBe(60_000)
  })
})

describe('createStallWatch', () => {
  function watchAt(): { watch: ReturnType<typeof createStallWatch>; pass(ms: number): void } {
    let time = 1000
    const watch = createStallWatch(() => time)
    return { watch, pass: (ms) => { time += ms } }
  }

  it('is a stall once data was asked for and none came for 20 seconds', () => {
    const { watch, pass } = watchAt()
    expect(STALL_MS).toBe(20_000)
    watch.asked()
    pass(STALL_MS - 1)
    expect(watch.stalled(false)).toBe(false)
    pass(1)
    expect(watch.stalled(false)).toBe(true)
  })

  it('is no stall while nothing is asked for', () => {
    const { watch, pass } = watchAt()
    pass(STALL_MS * 2)
    expect(watch.stalled(false)).toBe(false)
    watch.asked()
    expect(watch.stalled(false)).toBe(false)
  })

  it('counts the 20 seconds from the last data that came', () => {
    const { watch, pass } = watchAt()
    watch.asked()
    watch.asked()
    pass(15_000)
    watch.answered()
    pass(15_000)
    expect(watch.stalled(false)).toBe(false)
    pass(5000)
    expect(watch.stalled(false)).toBe(true)
  })

  it('is no stall while a track holds back with enough buffered, and counts anew once it asks again', () => {
    const { watch, pass } = watchAt()
    watch.asked()
    watch.held()
    pass(STALL_MS * 3)
    expect(watch.stalled(false)).toBe(false)
    watch.released()
    pass(STALL_MS - 1)
    expect(watch.stalled(false)).toBe(false)
    pass(1)
    expect(watch.stalled(false)).toBe(true)
  })

  it('is a stall even while a track holds back, once a track asking for data has none at the playhead', () => {
    const { watch, pass } = watchAt()
    watch.asked()
    watch.held()
    pass(STALL_MS)
    expect(watch.stalled(false)).toBe(false)
    expect(watch.stalled(true)).toBe(true)
  })
})

describe('streamStartFor', () => {
  it('starts the stream at the wanted position when none runs', () => {
    expect(streamStartFor(321, undefined, false)).toBe(321)
    expect(streamStartFor(321, undefined, true)).toBe(321)
  })

  it('keeps the running stream when it starts at the wanted position or the position is buffered', () => {
    expect(streamStartFor(321, 321, false)).toBeUndefined()
    expect(streamStartFor(100, 321, true)).toBeUndefined()
  })

  it('starts the stream again at a position sought to that is not buffered', () => {
    expect(streamStartFor(600, 321, false)).toBe(600)
  })
})

describe('switchDataState', () => {
  const stream = { delivered: false, ended: false, error: undefined, atEnd: false }

  it('waits for the new stream to deliver, even while old data still covers the position', () => {
    expect(switchDataState({ ...stream, covers: true })).toBe('waiting')
    expect(switchDataState({ ...stream, covers: false, delivered: true })).toBe('waiting')
  })

  it('is covered once the new stream delivered and the position holds data', () => {
    expect(switchDataState({ ...stream, covers: true, delivered: true })).toBe('covered')
  })

  it('fails with the error of a stream that stopped first', () => {
    const error = new Error('The video server sent no data')
    expect(switchDataState({ ...stream, covers: true, ended: true, error })).toBe(error)
  })

  it('fails when the stream ended without delivering', () => {
    const state = switchDataState({ ...stream, covers: true, ended: true })
    expect(state).toBeInstanceOf(Error)
    expect((state as Error).message).toBe('The stream ended early')
  })

  it('is covered when the stream ended with nothing left to deliver at the end of the video', () => {
    expect(switchDataState({ ...stream, covers: true, ended: true, atEnd: true })).toBe('covered')
  })
})

describe('resumeStart', () => {
  it('starts the fresh stream where the buffered data of the shorter track ends', () => {
    expect(resumeStart(42, [60, 58.5])).toBe(58.5)
  })

  it('starts at the playhead when a track holds nothing there', () => {
    expect(resumeStart(42, [60, undefined])).toBe(42)
    expect(resumeStart(42, [])).toBe(42)
  })
})

describe('waitForData', () => {
  it('ends once the data is there', async () => {
    let looks = 0
    await expect(waitForData(() => (++looks < 3 ? 'waiting' : 'covered'), 1)).resolves.toBe('covered')
    expect(looks).toBe(3)
  })

  it('fails with the error of a stream that stopped before the data came', async () => {
    const error = new Error('The video server sent no data')
    await expect(waitForData(() => error, 1)).rejects.toBe(error)
  })

  it('ends when the wait is given up, for example for a seek', async () => {
    await expect(waitForData(() => 'left', 1)).resolves.toBe('left')
  })
})
