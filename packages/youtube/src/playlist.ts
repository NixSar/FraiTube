import { randomUUID } from 'node:crypto'
import { YTNodes, type Helpers, type Innertube } from 'youtubei.js'
import { fromLockup, fromShortsLockup, MISSING_TEXT, pickImage } from './search'
import { PLAYLIST_EXPIRED_MESSAGE, type PlaylistInfo, type PlaylistPage, type PlaylistRequest, type VideoResult } from './types'

type YTNode = Helpers.YTNode
type Thumbnail = { url: string; width: number }

/** A page of a playlist that can load its next page. */
interface PlaylistFeed {
  readonly info?: {
    title?: string
    author?: { id?: string; name?: string }
    thumbnails?: readonly Thumbnail[]
    total_items?: string
  }
  readonly items: readonly YTNode[]
  readonly has_continuation: boolean
  getContinuation(): Promise<PlaylistFeed>
}

/** How many playlist pages keep their next page available. */
const REMEMBERED_PAGES = 50

/** What youtubei.js throws for a next page that holds nothing, which is how some playlists end. */
const EMPTY_PAGE_ERROR = 'Got empty continuation response'

/** The dot YouTube puts between the parts of a line of details. */
const BULLET = String.fromCodePoint(0x2022)

function shown(text: string): string {
  return text === MISSING_TEXT ? '' : text
}

/**
 * A playlist row as a video result, or undefined for a video that cannot play, such as a removed or
 * private one. The rows YouTube only recommends are left out by youtubei.js.
 */
function fromPlaylistVideo(node: YTNodes.PlaylistVideo): VideoResult | undefined {
  if (!node.is_playable) {
    return undefined
  }
  // The text under the title reads like "1.2M views", a dot and "3 years ago".
  const info = shown(node.video_info.toString()).split(BULLET).map((part) => part.trim())
  const isLive = node.is_live
  return {
    id: node.id,
    title: node.title.toString().trim(),
    channelId: shown(node.author.id),
    channelName: shown(node.author.name),
    channelAvatar: '',
    durationText: isLive ? '' : shown(node.duration.text),
    viewsText: info[0] ?? '',
    publishedText: info[1] ?? '',
    thumbnail: pickImage(node.thumbnails, 320),
    isLive
  }
}

/** A short as older playlist pages list it: no channel and no length. */
function fromReelItem(node: YTNodes.ReelItem): VideoResult | undefined {
  if (!node.id) {
    return undefined
  }
  return {
    id: node.id,
    title: node.title.toString().trim(),
    channelId: '',
    channelName: '',
    channelAvatar: '',
    durationText: '',
    viewsText: shown(node.views.toString()),
    publishedText: '',
    thumbnail: pickImage(node.thumbnails, 320),
    isLive: false,
    isShort: true
  }
}

function videoOf(node: YTNode): VideoResult | undefined {
  if (node.is(YTNodes.ReelItem)) {
    return fromReelItem(node)
  }
  if (node.is(YTNodes.PlaylistVideo)) {
    return fromPlaylistVideo(node)
  }
  if (node.is(YTNodes.LockupView)) {
    return node.content_type === 'VIDEO' ? fromLockup(node) : undefined
  }
  if (node.is(YTNodes.ShortsLockupView)) {
    const short = fromShortsLockup(node)
    return short && { ...short, isShort: true }
  }
  return undefined
}

export interface PlaylistReader {
  videos(request: PlaylistRequest): Promise<PlaylistPage>
}

export function createPlaylistReader(getInnertube: () => Promise<Innertube>): PlaylistReader {
  const pending = new Map<string, PlaylistFeed>()

  function remember(feed: PlaylistFeed): string | undefined {
    if (!feed.has_continuation) return undefined
    const token = randomUUID()
    pending.set(token, feed)
    for (const oldest of pending.keys()) {
      if (pending.size <= REMEMBERED_PAGES) break
      pending.delete(oldest)
    }
    return token
  }

  function page(feed: PlaylistFeed): Omit<PlaylistPage, 'playlist'> {
    const videos = feed.items.map(videoOf).filter((video) => video !== undefined)
    const continuation = remember(feed)
    return { videos, ...(continuation ? { continuation } : {}) }
  }

  return {
    async videos(request) {
      if (request.continuation) {
        const previous = pending.get(request.continuation)
        if (!previous) {
          throw new Error(PLAYLIST_EXPIRED_MESSAGE)
        }
        let next: PlaylistFeed
        try {
          next = await previous.getContinuation()
        } catch (cause) {
          if (cause instanceof Error && cause.message.startsWith(EMPTY_PAGE_ERROR)) {
            pending.delete(request.continuation)
            return { videos: [] }
          }
          // The token stays, so the page can be asked for again.
          throw cause
        }
        pending.delete(request.continuation)
        return page(next)
      }
      const found = await (await getInnertube()).getPlaylist(request.playlistId) as unknown as PlaylistFeed
      const count = found.info?.total_items ?? ''
      const author = found.info?.author
      const playlist: PlaylistInfo = {
        id: request.playlistId,
        title: found.info?.title?.trim() ?? '',
        channelId: shown(author?.id ?? ''),
        channelName: shown(author?.name ?? ''),
        videoCountText: shown(count),
        thumbnail: pickImage(found.info?.thumbnails, 320)
      }
      return { playlist, ...page(found) }
    }
  }
}
