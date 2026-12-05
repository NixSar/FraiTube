import { createRecordTableSql, type ModuleSchema, type Storage } from '@fraitube/storage'
import type { PlaylistInfo } from '@fraitube/youtube/types'
import type { HistoryVideo } from '../shared/history'
import {
  afterMove,
  inPlaylistOrder,
  isOwnPlaylistId,
  isPlaylistVideo,
  isStoredPlaylist,
  MAX_PLAYLISTS,
  MAX_PLAYLIST_VIDEOS,
  type MoveDirection,
  type PlaylistSummary,
  type PlaylistVideo,
  type StoredPlaylist
} from '../shared/playlists'

/**
 * One record per playlist, keyed by its ID, and one record per video of the user's own playlists,
 * keyed by playlist ID, a slash and the video ID, so sync merges each video on its own. Removing
 * either leaves a removal marker for sync.
 */
export const playlistsSchema: ModuleSchema = {
  module: 'playlists',
  migrations: [{ version: 1, up: `${createRecordTableSql('playlists')}\n${createRecordTableSql('playlist_items')}` }],
  synced: ['playlists', 'playlist_items']
}

/** The error of a playlist that holds as many videos as it can. */
export const PLAYLIST_FULL_MESSAGE = 'This playlist is full.'
/** The error of a video added to a playlist that is not stored, such as one removed in another window. */
export const PLAYLIST_GONE_MESSAGE = 'This playlist no longer exists.'
/** The error of a playlist made or saved once the app stores as many as it can. */
export const TOO_MANY_PLAYLISTS_MESSAGE = 'Too many playlists.'

export interface PlaylistsStore {
  /** Every stored playlist by name, the user's own with their video counts. */
  list(): PlaylistSummary[]
  /** Makes one of the user's own playlists, empty. */
  create(name: string): StoredPlaylist
  /** Renames one of the user's own playlists. */
  rename(playlistId: string, name: string): void
  /** Removes a playlist, and with one of the user's own its videos. */
  remove(playlistId: string): void
  /** Saves a YouTube playlist; one already saved keeps when it was saved and takes YouTube's current details. */
  saveYoutube(info: PlaylistInfo): void
  /** The videos of one of the user's own playlists, in their order. */
  videos(playlistId: string): PlaylistVideo[]
  /** Adds a video to the end of one of the user's own playlists; a video already in it stays where it is. */
  add(playlistId: string, video: HistoryVideo): void
  removeVideo(playlistId: string, videoId: string): void
  /** Moves a video toward the start or the end of its playlist, past the next video that is not among the hidden ones. */
  move(playlistId: string, videoId: string, direction: MoveDirection, hidden?: readonly string[]): void
  /**
   * Removes the videos whose playlist is not stored, which a sync merge leaves when one computer
   * removed a playlist and another added a video to it. True when it removed any.
   */
  tidy(): boolean
}

/** The most the store holds: playlists in all, and videos in one playlist. */
export interface PlaylistLimits {
  playlists: number
  videos: number
}

export function createPlaylistsStore(
  storage: Storage,
  now: () => number = Date.now,
  newId: () => string = () => crypto.randomUUID(),
  limits: PlaylistLimits = { playlists: MAX_PLAYLISTS, videos: MAX_PLAYLIST_VIDEOS }
): PlaylistsStore {
  const playlists = storage.records<StoredPlaylist>('playlists')
  const items = storage.records<PlaylistVideo>('playlist_items')

  function itemKey(playlistId: string, videoId: string): string {
    return `${playlistId}/${videoId}`
  }

  function own(playlistId: string): StoredPlaylist | undefined {
    const stored = playlists.get(playlistId)
    return isStoredPlaylist(stored) && stored.youtube === undefined ? stored : undefined
  }

  function videosOf(playlistId: string): PlaylistVideo[] {
    const prefix = `${playlistId}/`
    return inPlaylistOrder(items.list()
      .filter((record) => record.key.startsWith(prefix))
      .map((record) => record.value)
      .filter(isPlaylistVideo))
  }

  function refuseWhenFull(): void {
    if (playlists.list().filter((record) => isStoredPlaylist(record.value)).length >= limits.playlists) {
      throw new Error(TOO_MANY_PLAYLISTS_MESSAGE)
    }
  }

  return {
    list() {
      const counts = new Map<string, { count: number; first?: PlaylistVideo }>()
      for (const record of items.list()) {
        const playlistId = record.key.slice(0, record.key.indexOf('/'))
        if (!isPlaylistVideo(record.value)) continue
        const entry = counts.get(playlistId) ?? { count: 0 }
        entry.count += 1
        if (!entry.first || inPlaylistOrder([entry.first, record.value])[0] === record.value) {
          entry.first = record.value
        }
        counts.set(playlistId, entry)
      }
      return playlists.list()
        .map((record) => record.value)
        .filter(isStoredPlaylist)
        .map((playlist) => {
          const entry = playlist.youtube ? undefined : counts.get(playlist.id)
          return { ...playlist, videoCount: entry?.count ?? 0, ...(entry?.first && { firstVideoId: entry.first.videoId }) }
        })
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.createdAt - b.createdAt)
    },
    create(name) {
      refuseWhenFull()
      const playlist: StoredPlaylist = { id: newId(), name: name.trim(), createdAt: now() }
      playlists.put(playlist.id, playlist)
      return playlist
    },
    rename(playlistId, name) {
      const playlist = own(playlistId)
      if (playlist && playlist.name !== name.trim()) {
        playlists.put(playlistId, { ...playlist, name: name.trim() })
      }
    },
    remove(playlistId) {
      if (!isStoredPlaylist(playlists.get(playlistId))) {
        return
      }
      if (isOwnPlaylistId(playlistId)) {
        for (const video of videosOf(playlistId)) {
          items.remove(itemKey(playlistId, video.videoId))
        }
      }
      playlists.remove(playlistId)
    },
    saveYoutube(info) {
      const stored = playlists.get(info.id)
      if (!isStoredPlaylist(stored)) {
        refuseWhenFull()
      }
      playlists.put(info.id, {
        id: info.id,
        name: info.title.trim(),
        createdAt: isStoredPlaylist(stored) ? stored.createdAt : now(),
        youtube: { channelId: info.channelId, channelName: info.channelName, videoCountText: info.videoCountText, thumbnail: info.thumbnail }
      })
    },
    videos(playlistId) {
      return own(playlistId) ? videosOf(playlistId) : []
    },
    add(playlistId, video) {
      if (!own(playlistId)) {
        throw new Error(PLAYLIST_GONE_MESSAGE)
      }
      if (isPlaylistVideo(items.get(itemKey(playlistId, video.videoId)))) {
        return
      }
      const current = videosOf(playlistId)
      if (current.length >= limits.videos) {
        throw new Error(PLAYLIST_FULL_MESSAGE)
      }
      items.put(itemKey(playlistId, video.videoId), {
        videoId: video.videoId,
        title: video.title,
        channelId: video.channelId,
        channelName: video.channelName,
        channelAvatar: video.channelAvatar ?? '',
        durationSeconds: video.durationSeconds,
        ...(video.short === true ? { short: true } : {}),
        position: (current.at(-1)?.position ?? 0) + 1,
        addedAt: now()
      })
    },
    removeVideo(playlistId, videoId) {
      if (isPlaylistVideo(items.get(itemKey(playlistId, videoId)))) {
        items.remove(itemKey(playlistId, videoId))
      }
    },
    move(playlistId, videoId, direction, hidden = []) {
      // The whole playlist is numbered anew, so videos a merge left in the same place move one place too.
      afterMove(videosOf(playlistId), videoId, direction, hidden)?.forEach((video, index) => {
        if (video.position !== index + 1) {
          items.put(itemKey(playlistId, video.videoId), { ...video, position: index + 1 })
        }
      })
    },
    tidy() {
      const kept = new Set(playlists.list().map((record) => record.key))
      let removed = false
      for (const record of items.list()) {
        if (!kept.has(record.key.slice(0, record.key.indexOf('/')))) {
          items.remove(record.key)
          removed = true
        }
      }
      return removed
    }
  }
}
