/** What plays: a quality, by its height, and a language, by its audio track, empty when the video names none. */
export interface StreamChoice {
  height: number
  audioTrack: string
}

/** Moves the playing video to the quality and language wanted last, also when picked while the player could not switch. */
export interface QualityChoice {
  /** Switches to what is wanted, unless it plays already or the player is held. */
  apply(): void
  /** The player cannot switch now, since it reconnects or stopped. */
  hold(): void
  /** The player can switch again, to what was picked meanwhile. */
  release(): void
  /** Another video loads: a running switch no longer counts. */
  reset(): void
}

export interface QualityChoiceOptions {
  /** What the choice asks for, or undefined when the video has nothing to play. */
  wanted(): StreamChoice | undefined
  /** What plays, or is being switched to. */
  playing(): StreamChoice
  /** Switches, and ends once the new data is there or the switch failed. */
  switchTo(next: StreamChoice): Promise<void>
  /** Says what is being switched to and whether its language is another one, or undefined once it is there. */
  onSwitching(next: StreamChoice | undefined, languageChanges: boolean): void
}

export function createQualityChoice(options: QualityChoiceOptions): QualityChoice {
  let held = false
  /** Counts the switches, so one that another took over from does not end that one's notice. */
  let latest = 0

  function apply(): void {
    const next = options.wanted()
    const { height, audioTrack } = options.playing()
    if (held || !next || (next.height === height && next.audioTrack === audioTrack)) {
      return
    }
    const own = ++latest
    options.onSwitching(next, next.audioTrack !== audioTrack)
    void options.switchTo(next).finally(() => {
      if (own === latest) {
        options.onSwitching(undefined, false)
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
      options.onSwitching(undefined, false)
    }
  }
}
