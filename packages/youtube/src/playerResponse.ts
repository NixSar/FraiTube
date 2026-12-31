import type { Session } from 'youtubei.js'
import { readAbout } from './about'
import type { CaptionSource, RawCaptionTrack } from './captions'
import { readChapters } from './chapters'
import { readNext, readUpNext } from './next'
import { readStoryboard } from './storyboard'
import type { RawFormat, VideoDetails, VideoPlayback } from './types'

/** YouTube's answer to a player request, the parts the app reads. */
export interface RawPlayerResponse {
  playabilityStatus?: { status?: string; reason?: string }
  videoDetails?: {
    title?: string
    author?: string
    channelId?: string
    lengthSeconds?: string
    isLive?: boolean
  }
  streamingData?: {
    serverAbrStreamingUrl?: string
    adaptiveFormats?: RawFormat[]
  }
  captions?: {
    playerCaptionsTracklistRenderer?: { captionTracks?: RawCaptionTrack[] }
  }
  storyboards?: {
    playerStoryboardSpecRenderer?: { spec?: string }
  }
  playerConfig?: {
    mediaCommonConfig?: {
      mediaUstreamerRequestConfig?: { videoPlaybackUstreamerConfig?: string }
    }
  }
}

export function isPlayerResponse(value: unknown): value is RawPlayerResponse {
  return typeof value === 'object' && value !== null && 'playabilityStatus' in value
}

/** What the watch page shows about a video, from its player response and watch data. */
export function readDetails(videoId: string, response: RawPlayerResponse, watchData: unknown): VideoDetails {
  const details = response.videoDetails ?? {}
  const durationSeconds = Number(details.lengthSeconds ?? 0)
  const isLive = details.isLive ?? false
  const nextVideoId = readNext(watchData)
  return {
    videoId,
    title: details.title ?? '',
    author: details.author ?? '',
    channelId: details.channelId ?? '',
    durationSeconds,
    isLive,
    chapters: isLive ? [] : readChapters(watchData, durationSeconds),
    storyboard: isLive ? undefined : readStoryboard(response.storyboards?.playerStoryboardSpecRenderer?.spec, durationSeconds),
    about: readAbout(watchData, videoId),
    ...(nextVideoId ? { nextVideoId } : {}),
    upNext: readUpNext(watchData)
  }
}

/** What a player answer and the watch data say about a video and its subtitles, before its streams. */
export function readPlayback(videoId: string, response: RawPlayerResponse, watchData: unknown, captions: readonly CaptionSource[]): VideoPlayback {
  return {
    ...readDetails(videoId, response, watchData),
    status: response.playabilityStatus?.status ?? 'ERROR',
    reason: response.playabilityStatus?.reason,
    captions: captions.map(({ id, label, language, auto }) => ({ id, label, language, auto }))
  }
}

/** The watch data of a video, asked for on its own. Undefined when the request fails. */
export async function requestWatchData(session: Session, videoId: string): Promise<unknown> {
  try {
    return (await session.actions.execute('/next', { videoId })).data
  } catch {
    return undefined
  }
}
