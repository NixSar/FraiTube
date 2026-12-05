import { parseVideoId, playlistIdFromLink } from '@fraitube/youtube/ids'

/**
 * The in-app path a link points to, also when the link sits inside a shared text: a video's watch
 * page, playing on through the playlist the link names, or a playlist's page.
 */
export function pathIn(text: string): string | undefined {
  for (const candidate of text.match(/https?:\/\/\S+/g) ?? [text]) {
    // A link at the end of a sentence or inside brackets carries that punctuation along.
    const link = candidate.replace(/[)\]}>.,;:!?'"]+$/, '')
    const id = parseVideoId(link)
    const list = playlistIdFromLink(link)
    if (id) {
      return `/watch/${id}${list ? `?list=${list}` : ''}`
    }
    if (list) {
      return `/playlist/${list}`
    }
  }
  return undefined
}
