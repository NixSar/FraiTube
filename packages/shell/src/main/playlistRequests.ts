import { isVideoId } from '@fraitube/youtube/ids'
import { isHistoryVideo } from '../shared/history'
import {
  isAnyPlaylistId,
  isHiddenVideos,
  isMoveDirection,
  isOwnPlaylistId,
  isPlaylistInfo,
  isPlaylistName,
  type PlaylistSummary,
  type PlaylistVideo,
  type StoredPlaylist
} from '../shared/playlists'
import type { PlaylistsStore } from './playlistsStore'

/** The error of a request whose arguments are not what the bridge promises. */
export const REFUSED_MESSAGE = 'Request refused'

function refuse(): never {
  throw new Error(REFUSED_MESSAGE)
}

/** What a page may ask of the stored playlists. Every argument comes from a page and is checked before the store sees it. */
export interface PlaylistRequests {
  list(): PlaylistSummary[]
  create(name: unknown): StoredPlaylist
  rename(playlistId: unknown, name: unknown): void
  remove(playlistId: unknown): void
  save(info: unknown): void
  videos(playlistId: unknown): PlaylistVideo[]
  add(playlistId: unknown, video: unknown): void
  removeVideo(playlistId: unknown, videoId: unknown): void
  move(playlistId: unknown, videoId: unknown, direction: unknown, hidden?: unknown): void
}

/**
 * The stored playlists behind their checks, for the desktop's handlers and the phone's bridge alike.
 * `announce` tells every open page of a change.
 */
export function playlistRequests(store: PlaylistsStore, announce: () => void): PlaylistRequests {
  return {
    list: () => store.list(),
    create(name) {
      const playlist = store.create(isPlaylistName(name) ? name : refuse())
      announce()
      return playlist
    },
    rename(playlistId, name) {
      if (!isOwnPlaylistId(playlistId) || !isPlaylistName(name)) {
        refuse()
      }
      store.rename(playlistId, name)
      announce()
    },
    remove(playlistId) {
      store.remove(isAnyPlaylistId(playlistId) ? playlistId : refuse())
      announce()
    },
    save(info) {
      store.saveYoutube(isPlaylistInfo(info) ? info : refuse())
      announce()
    },
    videos: (playlistId) => store.videos(isOwnPlaylistId(playlistId) ? playlistId : refuse()),
    add(playlistId, video) {
      if (!isOwnPlaylistId(playlistId) || !isHistoryVideo(video)) {
        refuse()
      }
      store.add(playlistId, video)
      announce()
    },
    removeVideo(playlistId, videoId) {
      if (!isOwnPlaylistId(playlistId) || !isVideoId(videoId)) {
        refuse()
      }
      store.removeVideo(playlistId, videoId)
      announce()
    },
    move(playlistId, videoId, direction, hidden = []) {
      if (!isOwnPlaylistId(playlistId) || !isVideoId(videoId) || !isMoveDirection(direction) || !isHiddenVideos(hidden)) {
        refuse()
      }
      store.move(playlistId, videoId, direction, hidden)
      announce()
    }
  }
}
