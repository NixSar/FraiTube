import type { HistoryVideo } from '../../shared/history'
import { useFavoriteMenuItem } from '../modules/favorites/store'
import { useWatchedMenuItem } from '../modules/history/progress'
import { addToPlaylistItem } from '../modules/playlists/store'
import { playInNewWindowItem, type VideoMenuItem } from './videoMenu'

/**
 * The menu of a video, the same everywhere a video is listed. A video listed in a playlist is given
 * with the playlist's ID, so its new window plays on through the playlist.
 */
export function useVideoMenu(): { menuItems: (video: HistoryVideo, list?: string) => VideoMenuItem[] } {
  const { watchedItem } = useWatchedMenuItem()
  const { favoriteItem } = useFavoriteMenuItem()
  return {
    menuItems: (video, list) => [
      playInNewWindowItem(video.videoId, video.short, undefined, list),
      watchedItem(video),
      favoriteItem(video),
      addToPlaylistItem(video)
    ]
  }
}
