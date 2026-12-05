import { isShortsLink, playlistIdFromLink, videoIdFromLink } from '@fraitube/youtube/ids'

/** The page a YouTube link typed into the search field opens. */
export type LinkTarget =
  | { name: 'watch'; params: { videoId: string }; query: { short?: string; list?: string } }
  | { name: 'playlist'; params: { playlistId: string } }

/**
 * Where a typed YouTube link leads: a video link opens the video, playing on through its playlist
 * when the link names one, and a playlist link opens the playlist. Undefined for anything else,
 * which is searched.
 */
export function linkTarget(text: string): LinkTarget | undefined {
  const videoId = videoIdFromLink(text)
  const playlistId = playlistIdFromLink(text)
  if (videoId) {
    return { name: 'watch', params: { videoId }, query: { ...(isShortsLink(text) && { short: '1' }), ...(playlistId && { list: playlistId }) } }
  }
  return playlistId ? { name: 'playlist', params: { playlistId } } : undefined
}
