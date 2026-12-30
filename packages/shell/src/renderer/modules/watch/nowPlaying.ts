import { ref, shallowRef } from 'vue'
import { normalizeAvatar } from '@fraitube/subscriptions'
import { videoDetailsOf, type VideoDetails, type VideoPlayback } from '@fraitube/youtube/types'
import { MAX_HISTORY_CHANNEL_NAME_LENGTH, MAX_HISTORY_TITLE_LENGTH, type HistoryVideo } from '../../../shared/history'
import type { HandOver } from '../../../shared/pip'
import { queue } from '../playlists/queue'
import { loadWithRetries } from './playbackLoad'
import { STOPPED_MESSAGE } from './playerStatus'

/** What the watch page and the frame need from the player. */
export interface PlayerControls {
  seekTo(seconds: number): void
  pause(): void
  /** True while the video plays, or is about to carry on after loading. */
  isPlaying(): boolean
  readonly currentTime: number
  /** The exact second the video is at. */
  playheadSeconds(): number
  /** Starts a video that waited to take over, at the given second when there is one; a paused one stays paused there. */
  takeOver(seconds?: number, paused?: boolean): void
  /** The subtitle track showing, or empty while subtitles are off. */
  subtitleTrackId(): string
  /** The audio track of the chosen language, or empty when the video names none. */
  audioTrackId(): string
  /** True once the video has played to its end. */
  hasEnded(): boolean
  /** True while the video can carry on in the PiP window: it has loaded and has not ended. */
  canMoveToPip(): boolean
}

/** The video of this window's watch page. */
export const playback = shallowRef<VideoPlayback>()
/** What the watch page shows about its video, known before the video can play. */
export const details = shallowRef<VideoDetails>()
export const loadingVideo = ref(false)
/** Why the video's data could not be loaded, shown with "Try again". */
export const playbackError = ref('')
/** Where the video starts, when it does not start at its saved position. */
export const startSeconds = ref<number>()
/** The subtitle track a video brought back from the PiP window starts with, empty for off. */
export const startSubtitles = ref<string>()
/** The audio track of the language a video brought back from the PiP window starts in, instead of its original one. */
export const startAudioTrack = ref<string>()
/** The place on the open watch page where the player goes. */
export const pageSlot = shallowRef<HTMLElement>()
/** The player, while one is shown. */
export const controls = shallowRef<PlayerControls>()
/** True while the video plays on out of sight, after leaving its watch page, until the PiP window takes over. */
export const handingOff = ref(false)
/** True on a phone while the video plays in the small player over the tabs, after leaving its watch page. */
export const inSmallPlayer = ref(false)
/** True while the next video shown waits, buffered, to take over from the PiP window. */
export const takingOver = ref(false)
/** A video handed to the PiP window stops here after this long, even when the PiP window never took over. */
export const HAND_OFF_LIMIT_MS = 15_000

/** The video coming back from the PiP window, until its watch page opens it. */
let returningVideoId: string | undefined
/** The video whose data could not be loaded, which "Try again" loads. */
let failedVideoId: string | undefined

/** The videos opened as shorts in this window, from a short's card or a Shorts link. */
const shortVideos = new Set<string>()

/**
 * Notes that a video was opened as a short, so it is saved as one in the history. A video already
 * playing here is saved again now, with the mark.
 */
export function markShort(videoId: string): void {
  if (shortVideos.has(videoId)) {
    return
  }
  shortVideos.add(videoId)
  const playing = playback.value
  const video = playing?.videoId === videoId ? historyVideoOf(playing) : undefined
  if (video) {
    // When saving fails, the video keeps its entry without the mark.
    window.fraitube.recordHistory(video).catch(() => undefined)
  }
}

/** Whether a video was opened as a short in this window. */
export function isMarkedShort(videoId: string): boolean {
  return shortVideos.has(videoId)
}

/**
 * A video as the history, favorites and playlists save it, marked as a short when it was opened as
 * one in this window. None for a video YouTube refuses, whose answer names no title.
 */
export function historyVideoOf(video: VideoPlayback): HistoryVideo | undefined {
  if (!video.title) {
    return undefined
  }
  return {
    videoId: video.videoId,
    title: video.title.slice(0, MAX_HISTORY_TITLE_LENGTH),
    channelId: video.channelId,
    channelName: video.author.slice(0, MAX_HISTORY_CHANNEL_NAME_LENGTH),
    channelAvatar: normalizeAvatar(video.about.channelIcon),
    durationSeconds: video.durationSeconds,
    ...(isMarkedShort(video.videoId) ? { short: true } : {})
  }
}

/** The videos that waited long for data in this window and have not played since. */
const troubledVideos = new Set<string>()

/**
 * Notes that a video has waited long for data, or that it plays again. A noted video opens with
 * fresh playback data, since the kept data leads back to the server that sent none.
 */
export function markTroubled(videoId: string, troubled: boolean): void {
  if (troubled) {
    troubledVideos.add(videoId)
  } else {
    troubledVideos.delete(videoId)
  }
}

/**
 * The PiP window takes over, or closed before it did: a video kept out of sight stops and gives the
 * second it reached and whether it was paused.
 */
export function handOverNow(): HandOver | undefined {
  const player = controls.value
  if (!handingOff.value || !player) {
    return undefined
  }
  const given = { seconds: player.playheadSeconds(), paused: !player.isPlaying() }
  closeVideo()
  return given
}

/**
 * The PiP window's Back button: the query its video's watch page opens with. The video loads there
 * at the given second with its subtitle track, empty for off, and its language, and takes over from
 * the PiP window once buffered. A video still playing here, not yet taken over, carries on where it is.
 */
export function returnFromPip(videoId: string, seconds: number, subtitles: string | undefined, audio?: string): { t?: string; cc?: string; audio?: string } {
  if (playback.value?.videoId === videoId) {
    return {}
  }
  takingOver.value = true
  returningVideoId = videoId
  return { t: String(Math.floor(seconds)), ...(subtitles === undefined ? {} : { cc: subtitles }), ...(audio && { audio }) }
}

let handOffTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Hands the video to the PiP window: it plays on here, out of sight, while the PiP window loads it
 * with its subtitle track and language, and stops once the PiP window takes over at the second it
 * reached, or after HAND_OFF_LIMIT_MS. False when no video is shown.
 */
export function handOffToPip(): boolean {
  const video = playback.value
  const player = controls.value
  if (!video || !player) {
    return false
  }
  handingOff.value = true
  // A video playing through a playlist plays on through it in the PiP window.
  window.fraitube.openPip(video.videoId, player.playheadSeconds(), player.subtitleTrackId(), queue.value?.playlistId, player.audioTrackId())
  clearTimeout(handOffTimer)
  handOffTimer = setTimeout(() => {
    if (handingOff.value) {
      closeVideo()
    }
  }, HAND_OFF_LIMIT_MS)
  return true
}

let loadId = 0

/** The video whose details show, read afresh, since they may have arrived while its playback loaded. */
function shownDetailsId(): string | undefined {
  return details.value?.videoId
}

/**
 * Leaving the watch page: with the PiP setting on, a video that can carry on goes into the PiP
 * window, playing or paused as it was. With the setting off, or for a video that cannot play or has
 * ended, the video closes. A phone has one window: there a playing video goes into the small player
 * over the tabs, and a paused one closes.
 */
export function placeAfterLeaving(pipOnLeave: boolean, canMoveToPip: boolean, phone?: { playing: boolean }): 'pip' | 'small' | 'closed' {
  if (phone) {
    return phone.playing && canMoveToPip ? 'small' : 'closed'
  }
  return pipOnLeave && canMoveToPip ? 'pip' : 'closed'
}

/**
 * Shows a video on the watch page, from the given second or else its saved position, and closes
 * the PiP window. Its details show as soon as they are known, while the video is still loading.
 * The video already shown stays when it is the same one, moving to the given
 * second, and is replaced, saving its position, when it is another. A video coming back from the
 * PiP window brings its subtitle track, empty for off, and its language, and the PiP window stays
 * open, playing on, until this video takes over.
 */
export async function openVideo(videoId: string, start?: number, subtitles?: string, audio?: string): Promise<void> {
  const comingBack = takingOver.value && returningVideoId === videoId
  returningVideoId = undefined
  if (!comingBack) {
    takingOver.value = false
    window.fraitube.closePip()
  }
  handingOff.value = false
  if (playback.value?.videoId === videoId) {
    if (start !== undefined) {
      controls.value?.seekTo(start)
    }
    return
  }
  const id = ++loadId
  inSmallPlayer.value = false
  playback.value = undefined
  details.value = undefined
  startSeconds.value = start
  startSubtitles.value = subtitles
  startAudioTrack.value = audio
  playbackError.value = ''
  loadingVideo.value = true
  window.fraitube.getVideoDetails(videoId).then((found) => {
    if (id === loadId && !details.value) {
      details.value = found
    }
  }, () => {
    // The playback that follows shows the details, or why the video could not be loaded.
  })
  await showPlayback(videoId, id, troubledVideos.has(videoId))
}

/** Loads the video's playback and shows it, or why it could not be loaded, unless another load began since. */
async function showPlayback(videoId: string, id: number, fresh: boolean): Promise<void> {
  failedVideoId = undefined
  try {
    const result = await loadWithRetries(() => window.fraitube.getPlayback(videoId, fresh), () => id === loadId)
    if (id === loadId) {
      playback.value = result
      if (shownDetailsId() !== videoId) {
        details.value = videoDetailsOf(result)
      }
    }
  } catch {
    if (id === loadId) {
      failedVideoId = videoId
      playbackError.value = STOPPED_MESSAGE
    }
  } finally {
    if (id === loadId) {
      loadingVideo.value = false
    }
  }
}

/**
 * Loads the shown video afresh from YouTube, also one that could not be loaded. It starts again at
 * the second it reached, or from the beginning once it has ended, with the same subtitle track and
 * language, and its details stay on the page while it loads.
 */
export async function reloadVideo(): Promise<void> {
  const videoId = playback.value?.videoId ?? details.value?.videoId ?? failedVideoId
  if (!videoId) {
    return
  }
  const player = controls.value
  if (player && playback.value) {
    startSeconds.value = player.hasEnded() ? 0 : player.playheadSeconds()
    startSubtitles.value = player.subtitleTrackId()
    startAudioTrack.value = player.audioTrackId()
  }
  const id = ++loadId
  playback.value = undefined
  playbackError.value = ''
  loadingVideo.value = true
  await showPlayback(videoId, id, true)
}

/**
 * Whether the window can go back after its video moves to PiP: there is a page before, and it is
 * not another watch page, since opening a video there would close the PiP window again.
 */
export function canGoBackFromPip(back: unknown, routeName: (path: string) => unknown): boolean {
  return typeof back === 'string' && routeName(back) !== 'watch'
}

/** Where the Previous and Next buttons of a phone's video lead. */
export interface VideoSteps {
  /** Previous goes back to the video watched before, when the page before is a video's. */
  previous: boolean
  /** YouTube's next video, which Next opens. */
  next?: string
}

export function videoSteps(back: unknown, routeName: (path: string) => unknown, nextVideoId: string | undefined): VideoSteps {
  return { previous: typeof back === 'string' && routeName(back) === 'watch', ...(nextVideoId && { next: nextVideoId }) }
}

/** Stops and closes the video; the player saves its position as it closes. */
export function closeVideo(): void {
  loadId++
  clearTimeout(handOffTimer)
  handingOff.value = false
  inSmallPlayer.value = false
  takingOver.value = false
  returningVideoId = undefined
  failedVideoId = undefined
  playback.value = undefined
  details.value = undefined
  startSeconds.value = undefined
  startSubtitles.value = undefined
  startAudioTrack.value = undefined
  loadingVideo.value = false
  playbackError.value = ''
}
