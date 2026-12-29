/** Moves the playing video to the quality wanted last, also when it was picked while the player could not switch. */
export interface QualityChoice {
  /** Switches to the wanted quality, unless it plays already or the player is held. */
  apply(): void
  /** The player cannot switch now, since it reconnects or stopped. */
  hold(): void
  /** The player can switch again, to a quality picked meanwhile. */
  release(): void
  /** Another video loads: a running switch no longer counts. */
  reset(): void
}

export interface QualityChoiceOptions {
  /** The height the choice asks for, or undefined when the video has none to play. */
  wanted(): number | undefined
  /** The height that plays, or that is being switched to. */
  playing(): number
  /** Switches, and ends once the new quality is there or the switch failed. */
  switchTo(height: number): Promise<void>
  /** Says which height is being switched to, or undefined once it is there. */
  onSwitching(height: number | undefined): void
}

export function createQualityChoice(options: QualityChoiceOptions): QualityChoice {
  let held = false
  /** Counts the switches, so one that another took over from does not end that one's notice. */
  let latest = 0

  function apply(): void {
    const height = options.wanted()
    if (held || height === undefined || height === options.playing()) {
      return
    }
    const own = ++latest
    options.onSwitching(height)
    void options.switchTo(height).finally(() => {
      if (own === latest) {
        options.onSwitching(undefined)
      }
    })
  }

  return {
    apply,
    hold() {
      held = true
    },
    release() {
      held = false
      apply()
    },
    reset() {
      held = false
      latest += 1
      options.onSwitching(undefined)
    }
  }
}
