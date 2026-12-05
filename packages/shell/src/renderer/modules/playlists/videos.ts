import { isChannelId, normalizeAvatar } from '@fraitube/subscriptions'
import type { VideoResult } from '@fraitube/youtube/types'
import { formatClock, videoThumbnail, type HistoryVideo } from '../../../shared/history'
import type { PlaylistVideo } from '../../../shared/playlists'

/** A playlist's video as its page and the watch page's panel list it. */
export interface ListedVideo extends HistoryVideo {
  thumbnail: string
  /** Its length, or LIVE. */
  badge: string
  /** The texts under its title on the playlist's page. */
  details: string[]
}

/** A video of one of the user's own playlists. */
export function listedOwn(video: PlaylistVideo): ListedVideo {
  return {
    videoId: video.videoId,
    title: video.title,
    channelId: video.channelId,
    channelName: video.channelName,
    ...(video.channelAvatar ? { channelAvatar: video.channelAvatar } : {}),
    durationSeconds: video.durationSeconds,
    ...(video.short ? { short: true } : {}),
    thumbnail: videoThumbnail(video.videoId),
    badge: video.durationSeconds > 0 ? formatClock(video.durationSeconds) : '',
    details: []
  }
}

/** A video of a YouTube playlist. */
export function listedYoutube(video: VideoResult): ListedVideo {
  const avatar = normalizeAvatar(video.channelAvatar)
  return {
    videoId: video.id,
    title: video.title,
    channelId: isChannelId(video.channelId) ? video.channelId : '',
    channelName: video.channelName,
    ...(avatar ? { channelAvatar: avatar } : {}),
    durationSeconds: 0,
    ...(video.isShort ? { short: true } : {}),
    thumbnail: video.thumbnail,
    badge: video.isLive ? 'LIVE' : video.durationText,
    details: [video.viewsText, video.publishedText]
  }
}

/** A video YouTube lists, as a playlist keeps it; its length is not read there, so it is saved as 0. */
export function savedVideo(video: VideoResult, short = video.isShort === true): HistoryVideo {
  return historyVideoOf(listedYoutube({ ...video, isShort: short }))
}

/** A listed video as the history, favorites and playlists keep it. */
export function historyVideoOf(video: ListedVideo): HistoryVideo {
  return {
    videoId: video.videoId,
    title: video.title,
    channelId: video.channelId,
    channelName: video.channelName,
    ...(video.channelAvatar ? { channelAvatar: video.channelAvatar } : {}),
    durationSeconds: video.durationSeconds,
    ...(video.short ? { short: true } : {})
  }
}
