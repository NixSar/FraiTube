/** How long the controls stay after the pointer stops moving over a playing video. */
export const HIDE_CONTROLS_MS = 3000
/** How long the controls of a paused video stay after the pointer leaves the player. */
export const PAUSED_HIDE_MS = 1000

/** What decides when the controls hide. `inUse`: keyboard focus is inside them, or one of their menus is open. */
export interface ControlsState {
  paused: boolean
  pointerInside: boolean
  inUse: boolean
}

/**
 * How long until the controls hide: while playing they hide a while after the pointer stops,
 * while paused they stay as long as the pointer is over the player or they are in use, and hide
 * soon after. Undefined means they stay.
 */
export function controlsHideDelay(state: ControlsState): number | undefined {
  if (!state.paused) {
    return HIDE_CONTROLS_MS
  }
  return state.pointerInside || state.inUse ? undefined : PAUSED_HIDE_MS
}

/** A mouse event this soon after a finger lifted, in milliseconds, belongs to that finger's tap. */
export const TOUCH_CLICK_MS = 700

/** Follows the fingers on the player, to tell the touch that only brings up the hidden controls from the ones that act. */
export interface RevealingTouch {
  /** A finger touched the player. */
  start(controlsShown: boolean): void
  /** The finger lifted. */
  end(): void
  /** True for a mouse event that comes from the touch that brought up the controls. */
  owns(): boolean
}

export function createRevealingTouch(now: () => number = () => performance.now()): RevealingTouch {
  let revealing = false
  let liftedAt = -Infinity
  return {
    start(controlsShown) {
      revealing = !controlsShown
      liftedAt = -Infinity
    },
    end() {
      if (revealing) {
        revealing = false
        liftedAt = now()
      }
    },
    owns() {
      return revealing || now() - liftedAt < TOUCH_CLICK_MS
    }
  }
}

/** The space, in pixels, between the player's lower edge and an open menu's, plus a gap above the menu, on a phone, where it is largest. */
const MENU_CLEARANCE = 68
/** A menu's least height, in pixels, about two items. */
const MENU_MIN_HEIGHT = 64

/** The tallest a menu gets in a player of the given height, so it scrolls instead of leaving the player. */
export function playerMenuMaxHeight(playerHeight: number): number {
  return Math.max(MENU_MIN_HEIGHT, playerHeight - MENU_CLEARANCE)
}

/** The menu item the focus moves to from the given one with an arrow key, going round at the ends. */
export function nextMenuIndex(current: number, count: number, step: 1 | -1): number {
  if (count <= 0) {
    return -1
  }
  return current < 0 ? (step === 1 ? 0 : count - 1) : (current + step + count) % count
}

/** The parts of the control bar that come and go with the player's width; the others always show. */
export type ControlPart = 'chapter' | 'quality' | 'time' | 'audio' | 'pip' | 'subtitles'

/** The narrowest player each part shows in, so the bar stays one row: the first to go is the chapter title. */
export const CONTROL_PART_MIN_WIDTH: Record<ControlPart, number> = {
  chapter: 640,
  quality: 480,
  time: 380,
  audio: 320,
  pip: 240,
  subtitles: 200
}

/** The width the audio button takes with the gap beside it, in pixels, on a phone, where it is widest. */
export const AUDIO_BUTTON_WIDTH = 50

/**
 * Which parts of the control bar show at this player width. In a video with an audio button, the parts
 * that go before it need that much more width.
 */
export function shownControlParts(width: number, audioButton = false): Record<ControlPart, boolean> {
  const shown = {} as Record<ControlPart, boolean>
  for (const part of Object.keys(CONTROL_PART_MIN_WIDTH) as ControlPart[]) {
    const least = CONTROL_PART_MIN_WIDTH[part]
    shown[part] = width >= least + (audioButton && least > CONTROL_PART_MIN_WIDTH.audio ? AUDIO_BUTTON_WIDTH : 0)
  }
  return shown
}
