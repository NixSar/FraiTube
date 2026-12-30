/** Size of the PiP window when it opens, in pixels. */
export const PIP_DEFAULT_SIZE = { width: 400, height: 225 } as const
/** Smallest PiP window, in pixels; it keeps the 16:9 shape of a video. */
export const PIP_MIN_SIZE = { width: 240, height: 135 } as const
/** Space between the PiP window and the screen's edges when it opens, in pixels. */
export const PIP_MARGIN = 16
export const PIP_ASPECT_RATIO = 16 / 9

export interface Area {
  x: number
  y: number
  width: number
  height: number
}

/** Where the PiP window opens: the lower right corner of the screen's work area, smaller on a small screen. */
export function pipBounds(workArea: Area): Area {
  const room = Math.max(PIP_MIN_SIZE.width, Math.min(PIP_DEFAULT_SIZE.width, workArea.width - 2 * PIP_MARGIN))
  const width = Math.round(Math.min(room, (workArea.height - 2 * PIP_MARGIN) * PIP_ASPECT_RATIO))
  const shown = Math.max(PIP_MIN_SIZE.width, width)
  const height = Math.round(shown / PIP_ASPECT_RATIO)
  return {
    x: workArea.x + workArea.width - shown - PIP_MARGIN,
    y: workArea.y + workArea.height - height - PIP_MARGIN,
    width: shown,
    height
  }
}

/**
 * The in-app path of a video's PiP page or watch page, starting at the given second, with the
 * subtitle track to turn on: a track ID, or empty for subtitles off, the playlist the video plays
 * through, and the audio track of its language.
 */
function videoPath(page: 'pip' | 'watch', videoId: string, seconds: number, subtitles?: string, list?: string, audio?: string): string {
  const track = subtitles === undefined ? '' : `&cc=${encodeURIComponent(subtitles)}`
  const playlist = list === undefined ? '' : `&list=${encodeURIComponent(list)}`
  const language = audio === undefined ? '' : `&audio=${encodeURIComponent(audio)}`
  return `/${page}/${videoId}?t=${Math.max(0, Math.floor(seconds))}${track}${playlist}${language}`
}

/** The in-app path of the PiP page for a video, starting at the given second, with its subtitles, playlist and language. */
export function pipPath(videoId: string, seconds: number, subtitles?: string, list?: string, audio?: string): string {
  return videoPath('pip', videoId, seconds, subtitles, list, audio)
}

/** The in-app path of a video's watch page, starting at the given second, with its subtitles, playlist and language. */
export function watchPath(videoId: string, seconds: number, subtitles?: string, list?: string, audio?: string): string {
  return videoPath('watch', videoId, seconds, subtitles, list, audio)
}

/** Longest subtitle or audio track ID accepted from a page or a link. */
export const MAX_TRACK_LENGTH = 200

/**
 * The subtitles a moved video carries: a track ID, empty for subtitles off, or undefined when none
 * was passed or the value is not one, and the settings decide.
 */
export function subtitlesFrom(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= MAX_TRACK_LENGTH ? value : undefined
}

/** The audio track of the language a moved video carries, or undefined for its original language. */
export function audioTrackFrom(value: unknown): string | undefined {
  return subtitlesFrom(value) || undefined
}

/** What a player gives the player that takes its video over. */
export interface HandOver {
  /** The exact second the video reached. */
  seconds: number
  /** True when the video was paused, so it stays paused in the player that takes over. */
  paused: boolean
}

/** Longest position accepted in a hand-over, in seconds. */
const MAX_HAND_OVER_SECONDS = 1_000_000

export function isHandOver(value: unknown): value is HandOver {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { seconds, paused } = value as Partial<HandOver>
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_HAND_OVER_SECONDS &&
    typeof paused === 'boolean'
}

const START_KEYS = new Set(['t', 'cc', 'audio'])

/**
 * A watch page's query without its start second "t", subtitle track "cc" and language "audio", or
 * undefined when it has none of them. The page reads them once, so its history entry keeps none.
 */
export function withoutStart<Value>(query: Record<string, Value>): Record<string, Value> | undefined {
  const kept = Object.entries(query).filter(([key]) => !START_KEYS.has(key))
  return kept.length === Object.keys(query).length ? undefined : Object.fromEntries(kept)
}

/** The start second from a page's "t" query value, or undefined when there is none. */
export function startSecondsFrom(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d{1,7}$/.test(value)) {
    return undefined
  }
  return Number(value)
}
