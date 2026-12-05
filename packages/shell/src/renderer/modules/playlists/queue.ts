import { computed, shallowRef } from 'vue'
import { isOwnPlaylistId, needsMoreVideos, playlistSteps, playlistTitle } from '../../../shared/playlists'
import { SettingKey, shortsShown } from '../../../shared/settings'
import { settings } from '../../settings'
import { listedOwn, listedYoutube, type ListedVideo } from './videos'

/** The playlist this window plays through: its videos loaded so far, and the token for a YouTube playlist's next page. */
export interface PlayQueue {
  playlistId: string
  title: string
  videos: ListedVideo[]
  continuation?: string
  loading: boolean
  error: string
}

/** How many next pages one video may load while looking for the video that follows it. */
export const MAX_PAGES_AHEAD = 10

/** The playlist the video of this window plays through, while it plays through one. */
export const queue = shallowRef<PlayQueue>()

/** The playlist's videos that play in order: shorts only while Show Shorts is on, as on the playlist's page. */
export const queueVideos = computed(() => {
  const videos = queue.value?.videos ?? []
  return shortsShown(settings[SettingKey.showShorts]) ? videos : videos.filter((video) => !video.short)
})

const queueIds = computed(() => queueVideos.value.map((video) => video.videoId))

/**
 * The videos before and after the given one in the playlist that plays, or undefined when no
 * playlist plays or the video is not in it.
 */
export function queueSteps(videoId: string | undefined): { previous?: string; next?: string } | undefined {
  const ids = queueIds.value
  return videoId !== undefined && ids.includes(videoId) ? playlistSteps(ids, videoId) : undefined
}

/**
 * The query of the address that plays the given video on through the playlist: the playlist, and
 * the short mark of a video the playlist lists as a short. Undefined when no playlist plays.
 */
export function queueQuery(videoId: string): { list: string; short?: '1' } | undefined {
  const current = queue.value
  if (!current) {
    return undefined
  }
  const short = current.videos.find((video) => video.videoId === videoId)?.short === true
  return { ...(short ? { short: '1' as const } : {}), list: current.playlistId }
}

/** Rises with every playlist opened or closed, so a load that finishes late changes nothing. */
let loadId = 0
/** The loads asked for so far, one after another. */
let pending: Promise<void> = Promise.resolve()
let listening = false

function change(id: number, changed: Partial<PlayQueue>): void {
  if (id === loadId && queue.value) {
    queue.value = { ...queue.value, ...changed }
  }
}

/** One of the user's own playlists; one that is no longer stored stops playing as a playlist. */
async function loadOwn(id: number, playlistId: string): Promise<void> {
  const [playlists, videos] = await Promise.all([window.fraitube.listPlaylists(), window.fraitube.listPlaylistVideos(playlistId)])
  const playlist = playlists.find((stored) => stored.id === playlistId)
  if (playlist) {
    change(id, { title: playlist.name, videos: videos.map(listedOwn), loading: false, error: '' })
  } else if (id === loadId) {
    closeQueue()
  }
}

async function loadFirst(id: number, playlistId: string): Promise<void> {
  try {
    if (isOwnPlaylistId(playlistId)) {
      await loadOwn(id, playlistId)
    } else {
      const page = await window.fraitube.getPlaylist({ playlistId })
      change(id, { title: playlistTitle(page.playlist?.title), videos: page.videos.map(listedYoutube), continuation: page.continuation, loading: false })
    }
  } catch (cause) {
    change(id, { loading: false, error: cause instanceof Error ? cause.message : String(cause) })
  }
}

/**
 * Adds a YouTube playlist's next page. False for a page that failed to load: its token stays, so the
 * next video asks for it again.
 */
async function loadMore(id: number): Promise<boolean> {
  const current = queue.value
  if (id !== loadId || !current?.continuation) {
    return false
  }
  try {
    const page = await window.fraitube.getPlaylist({ playlistId: current.playlistId, continuation: current.continuation })
    const seen = new Set(current.videos.map((video) => video.videoId))
    const added = page.videos.map(listedYoutube).filter((video) => !seen.has(video.videoId))
    change(id, { videos: [...current.videos, ...added], continuation: page.continuation })
    return true
  } catch {
    return false
  }
}

function needsMore(videoId: string | undefined): boolean {
  const current = queue.value
  if (!current) {
    return false
  }
  const shown = new Set(queueIds.value)
  const all = current.videos.map((video) => video.videoId)
  return needsMoreVideos(all, videoId, current.continuation !== undefined, new Set(all.filter((id) => !shown.has(id))))
}

/** Loads next pages until a video follows the playing one, the list ends, a page fails or enough pages were tried. */
async function loadAround(id: number, videoId: string | undefined): Promise<void> {
  for (let pages = 0; pages < MAX_PAGES_AHEAD && id === loadId && needsMore(videoId); pages++) {
    if (!await loadMore(id)) {
      return
    }
  }
}

/** One of the user's own playlists that plays shows every change to it, made here, in another window or through sync. */
function listen(): void {
  if (listening) {
    return
  }
  listening = true
  window.fraitube.onPlaylistsChanged(() => {
    const current = queue.value
    if (current && isOwnPlaylistId(current.playlistId)) {
      const id = loadId
      // When the reload fails, the list stays as it was.
      pending = pending.then(() => loadOwn(id, current.playlistId)).catch(() => undefined)
    }
  })
}

/**
 * Plays through a playlist: loads it, unless it is the one already playing, and loads on until a
 * video follows the given one. The promise settles once that is known.
 */
export function showQueue(playlistId: string, videoId: string | undefined): Promise<void> {
  listen()
  const current = queue.value
  if (current?.playlistId !== playlistId || current.error) {
    const id = ++loadId
    queue.value = { playlistId, title: '', videos: [], loading: true, error: '' }
    pending = loadFirst(id, playlistId).then(() => loadAround(id, videoId))
  } else {
    const id = loadId
    pending = pending.then(() => loadAround(id, videoId))
  }
  return pending
}

/** Settles once the playlist that plays has loaded as far as asked. */
export function queueReady(): Promise<void> {
  return pending
}

/** The video no longer plays through a playlist. */
export function closeQueue(): void {
  loadId++
  queue.value = undefined
}
