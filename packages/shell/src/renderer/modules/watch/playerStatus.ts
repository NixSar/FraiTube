import { formatClock } from '../../../shared/history'

/** Shown while a video's details are fetched, before the player starts. */
export const VIDEO_DETAILS_STATUS = 'Getting video details'

/** Shown with "Try again" when a video's data could not be loaded, or when it stood still for too long and was stopped. */
export const STOPPED_MESSAGE = 'The video could not be loaded'

/** A video that has waited this long for data counts as troubled, and opens with fresh playback data next time. */
export const TROUBLED_AFTER_MS = 5000

export interface PlayerState {
  /** True while a stopped video reconnects. */
  reconnecting: boolean
  /** True when YouTube refused the stream or held its data back. */
  limited: boolean
  /** The quality being switched to, such as "1080p", or empty. */
  switchingTo: string
  /** Where the video starts, until its first picture shows. */
  startingAt: number | undefined
  /** True while playback waits for data. */
  buffering: boolean
}

/** What the player is doing, in a few words, or empty while it simply plays. */
export function playerStatusText(state: PlayerState): string {
  if (state.reconnecting) {
    return state.limited ? 'YouTube is limiting this connection, trying again' : 'Reconnecting'
  }
  // The old quality plays on during a switch, so the switch is only what it waits for once that runs out.
  if (state.switchingTo && state.buffering) {
    return `Switching to ${state.switchingTo}`
  }
  if (state.startingAt !== undefined) {
    return state.startingAt >= 1 ? `Starting at ${formatClock(state.startingAt)}` : 'Starting video'
  }
  return state.buffering ? 'Buffering' : ''
}
