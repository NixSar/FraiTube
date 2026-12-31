import { isVideoId } from './ids'
import { array, dig } from './json'
import { parseRawResults } from './search'
import type { VideoResult } from './types'

/**
 * The video YouTube plays after this one, from the video's watch page data (ytInitialData) or a /next
 * response. Undefined when YouTube names none.
 */
export function readNext(data: unknown): string | undefined {
  for (const set of array(dig(data, 'contents', 'twoColumnWatchNextResults', 'autoplay', 'autoplay', 'sets'))) {
    const videoId = dig(set, 'autoplayVideo', 'watchEndpoint', 'videoId')
    if (isVideoId(videoId)) {
      return videoId
    }
  }
  return undefined
}

/** The video cards of the related list, as YouTube sends them; a section's cards count as the list's own. */
function relatedCards(data: unknown): unknown[] {
  return array(dig(data, 'contents', 'twoColumnWatchNextResults', 'secondaryResults', 'secondaryResults', 'results'))
    .flatMap((item) => {
      const section = dig(item, 'itemSectionRenderer', 'contents')
      return section === undefined ? [item] : array(section)
    })
    .filter((item) => dig(item, 'lockupViewModel') !== undefined || dig(item, 'videoRenderer') !== undefined)
}

/**
 * The videos YouTube lists beside this one, from the video's watch page data (ytInitialData) or a
 * /next response, with the video YouTube plays next in the first place. Shorts rows, playlists and
 * mixes are left out, and the list is empty when YouTube sends none.
 */
export function readUpNext(data: unknown): VideoResult[] {
  let videos: VideoResult[]
  try {
    videos = parseRawResults(relatedCards(data)).videos
  } catch {
    // Cards in a shape the reader does not know give no list.
    return []
  }
  const nextVideoId = readNext(data)
  const place = videos.findIndex((video) => video.id === nextVideoId)
  const next = videos[place]
  return next && place > 0 ? [next, ...videos.slice(0, place), ...videos.slice(place + 1)] : videos
}
