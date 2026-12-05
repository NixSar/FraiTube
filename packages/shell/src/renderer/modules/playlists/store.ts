import { computed, ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import type { HistoryVideo } from '../../../shared/history'
import type { PlaylistSummary } from '../../../shared/playlists'
import type { VideoMenuItem } from '../../components/videoMenu'

/** The stored playlists by name, shared by every page in this window and kept current. */
const playlists = shallowRef<PlaylistSummary[]>([])
const loaded = shallowRef(false)
/** How often the playlists or their videos changed, so pages that show a playlist's videos load them again. */
const changes = shallowRef(0)
const savedIds = computed(() => new Set(playlists.value.filter((playlist) => playlist.youtube).map((playlist) => playlist.id)))
let started = false

async function reload(): Promise<void> {
  try {
    playlists.value = await window.fraitube.listPlaylists()
  } catch {
    // The list stays as it was until the next change loads it again.
  } finally {
    loaded.value = true
  }
}

function start(): void {
  if (!started) {
    started = true
    window.fraitube.onPlaylistsChanged(() => {
      changes.value += 1
      void reload()
    })
    void reload()
  }
}

/** The stored playlists by name, whether they have loaded, and a count that rises with every change to them or their videos. */
export function usePlaylists(): {
  playlists: ShallowRef<PlaylistSummary[]>
  loaded: ShallowRef<boolean>
  changes: ShallowRef<number>
  /** The IDs of the saved YouTube playlists. */
  savedIds: ComputedRef<Set<string>>
} {
  start()
  return { playlists, loaded, changes, savedIds }
}

/** Why a request failed, without the words Electron puts before an error of the main process. */
export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(cause)
}

/** Runs changes for a page: `error` says why the last one failed, and is empty while none did. */
export function useChange(): { error: Ref<string>; run: (change: () => Promise<unknown>) => Promise<void> } {
  const error = ref('')
  async function run(change: () => Promise<unknown>): Promise<void> {
    error.value = ''
    try {
      await change()
    } catch (cause) {
      error.value = errorMessage(cause)
    }
  }
  return { error, run }
}

/** The user's own playlists, which videos can be added to. */
export function ownPlaylists(all: readonly PlaylistSummary[]): PlaylistSummary[] {
  return all.filter((playlist) => playlist.youtube === undefined)
}

/** The video the "Add to playlist" dialog is open for, while it is open. */
export const videoToAdd = shallowRef<HistoryVideo>()

/** The menu item that opens the dialog which adds a video to one of the user's own playlists. */
export function addToPlaylistItem(video: HistoryVideo, open: (video: HistoryVideo) => void = (chosen) => { videoToAdd.value = chosen }): VideoMenuItem {
  return { label: 'Add to playlist', run: () => open(video) }
}

/** The line under a stored playlist's name: how many videos it holds, or for a YouTube playlist its channel and YouTube's count. */
export function playlistDetails(playlist: PlaylistSummary): string[] {
  if (playlist.youtube) {
    return [playlist.youtube.channelName, playlist.youtube.videoCountText].filter(Boolean)
  }
  return [playlist.videoCount === 1 ? '1 video' : `${playlist.videoCount} videos`]
}
