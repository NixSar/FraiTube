import { isChannelId } from '@fraitube/subscriptions'
import { isPlaylistId, isVideoId } from '@fraitube/youtube/ids'
import type { PlaylistInfo } from '@fraitube/youtube/types'
import { isHistoryVideo, MAX_HISTORY_CHANNEL_NAME_LENGTH, type HistoryVideo } from './history'
import { isUuid } from './uuid'

export const MAX_PLAYLIST_NAME_LENGTH = 100
/** Most videos one of the user's own playlists holds. */
export const MAX_PLAYLIST_VIDEOS = 5000
/** Most playlists the app stores, the user's own and the saved YouTube ones together. */
export const MAX_PLAYLISTS = 1000
const MAX_COUNT_TEXT_LENGTH = 50
const MAX_THUMBNAIL_LENGTH = 500

/** What a saved YouTube playlist keeps of YouTube's, to show its card. Its videos are always read from YouTube. */
export interface SavedYoutubePlaylist {
  channelId: string
  channelName: string
  videoCountText: string
  thumbnail: string
}

/**
 * A stored playlist: one of the user's own, whose ID this app made, or a saved YouTube playlist,
 * whose ID is YouTube's.
 */
export interface StoredPlaylist {
  id: string
  name: string
  /** When it was created or saved, in milliseconds. */
  createdAt: number
  /** Present for a saved YouTube playlist. */
  youtube?: SavedYoutubePlaylist
}

/** A stored playlist as the Playlists page lists it. */
export interface PlaylistSummary extends StoredPlaylist {
  /** How many videos one of the user's own playlists holds; 0 for a saved YouTube playlist. */
  videoCount: number
  /** The first video of one of the user's own playlists, whose picture stands for the playlist. */
  firstVideoId?: string
}

/** A video in one of the user's own playlists. */
export interface PlaylistVideo extends HistoryVideo {
  /** Its place in the playlist: videos show in rising order. */
  position: number
  /** When it was added, in milliseconds. */
  addedAt: number
}

/** The ID of one of the user's own playlists. */
export function isOwnPlaylistId(value: unknown): value is string {
  return isUuid(value)
}

/** The ID of a playlist the app can open: one of the user's own or a YouTube playlist. */
export function isAnyPlaylistId(value: unknown): value is string {
  return isOwnPlaylistId(value) || isPlaylistId(value)
}

/** The playlist a page's "list" query value or a passed value names, or undefined when it names none the app can open. */
export function playlistIdFrom(value: unknown): string | undefined {
  return isAnyPlaylistId(value) ? value : undefined
}

/** A playlist name: not blank and not too long. */
export function isPlaylistName(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_PLAYLIST_NAME_LENGTH
}

function isSavedYoutube(value: unknown): value is SavedYoutubePlaylist {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const saved = value as Partial<SavedYoutubePlaylist>
  return (saved.channelId === '' || isChannelId(saved.channelId)) &&
    typeof saved.channelName === 'string' && saved.channelName.length <= MAX_HISTORY_CHANNEL_NAME_LENGTH &&
    typeof saved.videoCountText === 'string' && saved.videoCountText.length <= MAX_COUNT_TEXT_LENGTH &&
    typeof saved.thumbnail === 'string' && saved.thumbnail.length <= MAX_THUMBNAIL_LENGTH &&
    (saved.thumbnail === '' || saved.thumbnail.startsWith('https://'))
}

/** A YouTube playlist a page asks to save. */
export function isPlaylistInfo(value: unknown): value is PlaylistInfo {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const info = value as Partial<PlaylistInfo>
  return isPlaylistId(info.id) && isPlaylistName(info.title) && isSavedYoutube(info)
}

/** The title a playlist shows when YouTube sends none. */
export const UNTITLED_PLAYLIST = 'Playlist'

/** The title a YouTube playlist shows and is saved under: YouTube's, cut to the length a name may have. */
export function playlistTitle(title: string | undefined): string {
  return (title ?? '').trim().slice(0, MAX_PLAYLIST_NAME_LENGTH).trim() || UNTITLED_PLAYLIST
}

/** A YouTube playlist as it can be saved: whatever YouTube sends that the check above refuses is cut or left out. */
export function savedPlaylistInfo(info: PlaylistInfo): PlaylistInfo {
  return {
    id: info.id,
    title: playlistTitle(info.title),
    channelId: isChannelId(info.channelId) ? info.channelId : '',
    channelName: info.channelName.slice(0, MAX_HISTORY_CHANNEL_NAME_LENGTH),
    videoCountText: info.videoCountText.length <= MAX_COUNT_TEXT_LENGTH ? info.videoCountText : '',
    thumbnail: info.thumbnail.startsWith('https://') && info.thumbnail.length <= MAX_THUMBNAIL_LENGTH ? info.thumbnail : ''
  }
}

export function isStoredPlaylist(value: unknown): value is StoredPlaylist {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const playlist = value as Partial<StoredPlaylist>
  return isPlaylistName(playlist.name) && typeof playlist.createdAt === 'number' &&
    (playlist.youtube === undefined ? isOwnPlaylistId(playlist.id) : isPlaylistId(playlist.id) && isSavedYoutube(playlist.youtube))
}

export function isPlaylistVideo(value: unknown): value is PlaylistVideo {
  if (!isHistoryVideo(value)) {
    return false
  }
  const video = value as Partial<PlaylistVideo>
  return typeof video.position === 'number' && Number.isFinite(video.position) && typeof video.addedAt === 'number'
}

/** Which way a video moves in its playlist: -1 toward the start, 1 toward the end. */
export type MoveDirection = -1 | 1

export function isMoveDirection(value: unknown): value is MoveDirection {
  return value === -1 || value === 1
}

/** The videos of a playlist in their order; videos two computers put in the same place go by when they were added. */
export function inPlaylistOrder<Video extends PlaylistVideo>(videos: readonly Video[]): Video[] {
  return [...videos].sort((a, b) => a.position - b.position || a.addedAt - b.addedAt || a.videoId.localeCompare(b.videoId))
}

/** The videos a page hides, which a move steps over: video IDs, no more than a playlist holds. */
export function isHiddenVideos(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_PLAYLIST_VIDEOS && value.every(isVideoId)
}

/**
 * The playlist's order after a video moved past the next shown video in the given direction, stepping
 * over the hidden ones; undefined when no shown video lies that way or the video is not in the playlist.
 */
export function afterMove<Video extends { videoId: string }>(
  ordered: readonly Video[],
  videoId: string,
  direction: MoveDirection,
  hidden: readonly string[] = []
): Video[] | undefined {
  const from = ordered.findIndex((video) => video.videoId === videoId)
  const moved = ordered[from]
  if (!moved) {
    return undefined
  }
  const skipped = new Set(hidden)
  let to = from + direction
  while (ordered[to] && skipped.has(ordered[to]!.videoId)) {
    to += direction
  }
  if (!ordered[to]) {
    return undefined
  }
  const order = ordered.filter((video) => video !== moved)
  order.splice(to, 0, moved)
  return order
}

/** The videos before and after one in a list that plays in order; neither for a video not in it. */
export function playlistSteps(videoIds: readonly string[], currentId: string | undefined): { previous?: string; next?: string } {
  const index = currentId === undefined ? -1 : videoIds.indexOf(currentId)
  if (index < 0) {
    return {}
  }
  const previous = videoIds[index - 1]
  const next = videoIds[index + 1]
  return { ...(previous !== undefined && { previous }), ...(next !== undefined && { next }) }
}

/**
 * Whether a list that plays in order needs its next page loaded: one is left, and the playing video
 * is not among the loaded ones or no loaded video that plays follows it. The hidden videos are the
 * loaded ones that do not play, such as shorts while Show Shorts is off.
 */
export function needsMoreVideos(videoIds: readonly string[], currentId: string | undefined, hasMore: boolean, hidden: ReadonlySet<string> = new Set()): boolean {
  if (!hasMore || currentId === undefined) {
    return false
  }
  const index = videoIds.indexOf(currentId)
  return index < 0 || !videoIds.slice(index + 1).some((videoId) => !hidden.has(videoId))
}
