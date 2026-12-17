import { afterEach, describe, expect, it, vi } from 'vitest'
import { getVolumeControl, MAX_VOLUME, volumeToGain } from '../../packages/player/src/volume'

describe('volumeToGain', () => {
  it('turns percent into a gain factor', () => {
    expect(volumeToGain(100)).toBe(1)
    expect(volumeToGain(150)).toBe(1.5)
    expect(volumeToGain(0)).toBe(0)
  })

  it('keeps the gain within 0 and the highest volume', () => {
    expect(volumeToGain(-20)).toBe(0)
    expect(volumeToGain(MAX_VOLUME + 100)).toBe(MAX_VOLUME / 100)
  })

  it('plays at normal loudness for a broken value', () => {
    expect(volumeToGain(Number.NaN)).toBe(1)
  })
})

describe('getVolumeControl', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function setUp(): { media: HTMLMediaElement; gain: { value: number }; context: ReturnType<typeof vi.fn> } {
    const gain = { value: 1 }
    const stage = { gain, connect: vi.fn() }
    const context = vi.fn(function () {
      return {
        createGain: () => stage,
        createMediaElementSource: () => ({ connect: () => stage }),
        destination: {},
        resume: () => Promise.resolve()
      }
    })
    vi.stubGlobal('AudioContext', context)
    const media = { volume: 1, paused: false, addEventListener: vi.fn() } as unknown as HTMLMediaElement
    return { media, gain, context }
  }

  it('lets the element play its own sound up to 100%', () => {
    const { media, context } = setUp()
    const control = getVolumeControl(media)
    control.setVolume(40)
    expect(media.volume).toBe(0.4)
    control.setMuted(true)
    expect(media.volume).toBe(0)
    control.setMuted(false)
    control.setVolume(100)
    expect(media.volume).toBe(1)
    expect(context).not.toHaveBeenCalled()
  })

  it('adds one gain stage with a large buffer above 100%, and keeps using it below', () => {
    const { media, gain, context } = setUp()
    const control = getVolumeControl(media)
    control.setVolume(150)
    expect(context).toHaveBeenCalledExactlyOnceWith({ latencyHint: 'playback' })
    expect(media.volume).toBe(1)
    expect(gain.value).toBe(1.5)
    control.setVolume(50)
    control.setVolume(200)
    control.setVolume(50)
    expect(context).toHaveBeenCalledTimes(1)
    expect(media.volume).toBe(1)
    expect(gain.value).toBe(0.5)
  })
})
