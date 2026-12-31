/** When the visitor number changes: only once YouTube refuses it, or for every video. */
export type VisitorRule = 'keep' | 'everyVideo'

/** What the app decides about a way's visitor number, and hears of it. */
export interface VisitorOptions {
  /** Read at every video, so a changed rule counts from the next one. */
  rule: () => VisitorRule
  /** The number is dropped, with the reason in words. */
  onChange?: (reason: string) => void
}

/** Decides when a way's visitor number is dropped. */
export interface VisitorKeeper {
  /** A video is about to load. */
  videoStarts(): void
  /** YouTube refused the visitor. */
  refused(): void
}

/** `forget` drops the number. */
export function createVisitorKeeper({ rule, onChange }: VisitorOptions, forget: () => void): VisitorKeeper {
  /** True while the number in use has loaded a video. */
  let used = false

  function drop(reason: string): void {
    forget()
    used = false
    onChange?.(reason)
  }

  return {
    videoStarts() {
      if (used && rule() === 'everyVideo') {
        drop('every video gets a new one')
      }
      used = true
    },
    refused: () => drop('YouTube refused the last one')
  }
}
