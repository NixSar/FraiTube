/** Highest volume, in percent of the video's own loudness. */
export const MAX_VOLUME = 200

/** Turns a volume in percent into a gain factor, clamped to 0 to MAX_VOLUME percent. */
export function volumeToGain(percent: number): number {
  if (!Number.isFinite(percent)) {
    return 1
  }
  return Math.min(Math.max(percent, 0), MAX_VOLUME) / 100
}

export interface VolumeControl {
  setVolume(percent: number): void
  setMuted(muted: boolean): void
}

const controls = new WeakMap<HTMLMediaElement, VolumeControl>()

/**
 * Sets the element's loudness. Up to 100% the element plays its sound itself. The first volume above
 * 100% routes the sound through a gain stage, where it stays for the element's lifetime, since a media
 * element cannot leave an audio graph. The stage asks for a large buffer: a video needs no quick
 * answer to its sound, and a small buffer can crackle on a busy phone.
 */
export function getVolumeControl(media: HTMLMediaElement): VolumeControl {
  const existing = controls.get(media)
  if (existing) {
    return existing
  }

  let volume = 100
  let muted = false
  let gain: GainNode | undefined

  function addGainStage(): GainNode {
    const context = new AudioContext({ latencyHint: 'playback' })
    const stage = context.createGain()
    context.createMediaElementSource(media).connect(stage).connect(context.destination)
    media.volume = 1
    // The audio context may start suspended until playback begins.
    media.addEventListener('play', () => {
      void context.resume()
    })
    if (!media.paused) {
      void context.resume()
    }
    return stage
  }

  const apply = (): void => {
    const factor = muted ? 0 : volumeToGain(volume)
    if (factor > 1) {
      gain ??= addGainStage()
    }
    if (gain) {
      gain.gain.value = factor
    } else {
      media.volume = factor
    }
  }

  const control: VolumeControl = {
    setVolume(percent) {
      volume = percent
      apply()
    },
    setMuted(value) {
      muted = value
      apply()
    }
  }
  controls.set(media, control)
  return control
}
