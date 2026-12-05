import { randomUUID } from 'node:crypto'
import { Innertube, Parser, YTNodes, type Helpers, type Types, type YT } from 'youtubei.js'
import { isPlaylistId } from './ids'
import { SEARCH_EXPIRED_MESSAGE, type ChannelResult, type PlaylistInfo, type SearchFilter, type SearchPage, type SearchRequest, type VideoResult } from './types'

type YTNode = Helpers.YTNode
type Thumbnail = { url: string; width: number }

/** What YouTube is asked for with each filter. */
export const FILTER_OPTIONS: Record<SearchFilter, Types.SearchFilters> = {
  all: { type: 'all' },
  videos: { type: 'video' },
  live: { type: 'video', features: ['live'] },
  channels: { type: 'channel' },
  shorts: { type: 'shorts' },
  playlists: { type: 'playlist' }
}
/** How many unfinished searches keep their next page available. */
const REMEMBERED_SEARCHES = 50
/** A page with fewer videos, channels and playlists than this takes the next pages too. */
export const FILL_COUNT = 20
/** How many next pages one page may take to reach FILL_COUNT. */
export const FILL_PAGES = 2

const SHORTS_PAGE_TYPE = 'WEB_PAGE_TYPE_SHORTS'
const MEMBERS_ONLY_BADGES = new Set(['BADGE_STYLE_TYPE_MEMBERS_ONLY', 'BADGE_MEMBERS_ONLY'])

function absolute(url: string | undefined): string {
  if (!url) return ''
  return url.startsWith('//') ? `https:${url}` : url
}

/** The smallest image at least `minWidth` wide, or the largest one there is. */
export function pickImage(images: readonly Thumbnail[] | undefined, minWidth: number): string {
  const sorted = [...(images ?? [])].sort((a, b) => a.width - b.width)
  return absolute((sorted.find((image) => image.width >= minWidth) ?? sorted.at(-1))?.url)
}

function text(value: { toString(): string } | undefined | null): string {
  return value?.toString().trim() ?? ''
}

/** True when a link opens the Shorts player. */
export function opensShort(endpoint: YTNodes.NavigationEndpoint | undefined): boolean {
  const metadata = endpoint?.metadata
  return metadata?.page_type === SHORTS_PAGE_TYPE || (metadata?.url?.startsWith('/shorts/') ?? false)
}

export function toVideo(node: YTNodes.Video): VideoResult {
  return {
    id: node.video_id,
    title: text(node.title),
    channelId: node.author.id,
    channelName: node.author.name,
    channelAvatar: pickImage(node.author.thumbnails, 68),
    durationText: node.duration.text ?? '',
    viewsText: text(node.view_count ?? node.short_view_count),
    publishedText: text(node.published),
    thumbnail: pickImage(node.thumbnails, 320),
    isLive: node.is_live
  }
}

function fromGridVideo(node: YTNodes.GridVideo): VideoResult {
  const isLive = node.thumbnail_overlays.some((overlay) => overlay.is(YTNodes.ThumbnailOverlayTimeStatus) && overlay.style === 'LIVE')
  // A card that names no channel has no author.
  const author: typeof node.author | undefined = node.author
  return {
    id: node.video_id,
    title: text(node.title),
    channelId: author?.id ?? '',
    channelName: author?.name ?? '',
    channelAvatar: pickImage(author?.thumbnails, 68),
    durationText: isLive ? '' : text(node.duration),
    viewsText: text(node.views.isEmpty() ? node.short_view_count : node.views),
    publishedText: text(node.published),
    thumbnail: pickImage(node.thumbnails, 320),
    isLive
  }
}

/** A newer video card as a video result, or undefined when it is no video or only for channel members. */
export function fromLockup(node: YTNodes.LockupView): VideoResult | undefined {
  const rows = node.metadata?.metadata?.metadata_rows ?? []
  if (!node.content_id || rows.some((row) => row.badges?.some((badge) => MEMBERS_ONLY_BADGES.has(badge.style)))) {
    return undefined
  }
  const image = node.content_image?.is(YTNodes.ThumbnailView) ? node.content_image : undefined
  const badges: { text: string; style: string }[] = []
  for (const overlay of image?.overlays ?? []) {
    if (overlay.is(YTNodes.ThumbnailBottomOverlayView, YTNodes.ThumbnailOverlayBadgeView)) {
      for (const badge of overlay.badges) {
        badges.push({ text: badge.text ?? '', style: badge.badge_style ?? '' })
      }
    }
  }
  const live = badges.some((badge) => badge.style.includes('LIVE') || badge.text === 'LIVE')
  const length = badges.find((badge) => /^\d+(:\d{2})+$/.test(badge.text))
  const parts = rows
    .flatMap((row) => row.metadata_parts ?? [])
    .map((part) => text(part.text))
    .filter(Boolean)
  const viewsText = parts.find((part) => /\b(views?|watching)\b/i.test(part)) ?? ''
  const publishedText = parts.find((part) => /\bago\b|^(Streamed|Premiered|Premieres|Scheduled)\b/i.test(part)) ?? ''
  const avatar = node.metadata?.image?.is(YTNodes.DecoratedAvatarView) ? node.metadata.image : undefined
  const channelId: unknown = avatar?.renderer_context?.command_context?.on_tap?.payload?.browseId
  return {
    id: node.content_id,
    title: text(node.metadata?.title),
    channelId: typeof channelId === 'string' ? channelId : '',
    channelName: parts.find((part) => part !== viewsText && part !== publishedText) ?? '',
    channelAvatar: pickImage(avatar?.avatar?.image, 68),
    durationText: live ? '' : length?.text ?? '',
    viewsText,
    publishedText,
    thumbnail: pickImage(image?.image, 320),
    isLive: live
  }
}

/** A card of a Shorts row. It names no channel. */
export function fromShortsLockup(node: YTNodes.ShortsLockupView): VideoResult | undefined {
  const id: unknown = node.on_tap_endpoint?.payload?.videoId
  if (typeof id !== 'string' || !id) {
    return undefined
  }
  return {
    id,
    title: text(node.overlay_metadata?.primary_text),
    channelId: '',
    channelName: '',
    channelAvatar: '',
    durationText: '',
    viewsText: text(node.overlay_metadata?.secondary_text),
    publishedText: '',
    thumbnail: pickImage(node.thumbnail_view_model?.image ?? node.thumbnail, 320) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    isLive: false
  }
}

function toChannel(node: YTNodes.Channel): ChannelResult {
  // YouTube now puts the handle where the subscriber count used to be, and the subscriber count in its place.
  const first = text(node.subscriber_count)
  const second = text(node.video_count)
  const hasHandle = first.startsWith('@')
  return {
    id: node.id,
    name: node.author.name,
    handle: hasHandle ? first : '',
    subscribersText: hasHandle ? second : first,
    avatar: pickImage(node.author.thumbnails, 88)
  }
}

/** A text that counts a playlist's videos, such as "42 videos" or "1 video". */
const VIDEO_COUNT = /^[\d.,]+[KMB]?\+? (videos?|episodes?|lessons?)$/i
/** What youtubei.js gives for a text YouTube does not send. */
export const MISSING_TEXT = 'N/A'
/** The kinds of card that open as a playlist: playlists, albums, podcasts and courses. */
const PLAYLIST_CARD_TYPES: ReadonlySet<string> = new Set(['PLAYLIST', 'ALBUM', 'PODCAST', 'COURSE'])

/**
 * A playlist's card as a playlist, or undefined for anything else, such as a mix, whose ID is no
 * playlist's. A card that names no channel takes the given one, the channel whose page lists it.
 */
export function toPlaylistCard(node: YTNode, channel?: { id: string; name: string }): PlaylistInfo | undefined {
  if (node.is(YTNodes.Playlist, YTNodes.GridPlaylist)) {
    if (!isPlaylistId(node.id)) {
      return undefined
    }
    const author = node.author && 'id' in node.author ? node.author : undefined
    return {
      id: node.id,
      title: text(node.title),
      channelId: (author && author.id !== MISSING_TEXT ? author.id : '') || channel?.id || '',
      channelName: (author && author.name !== MISSING_TEXT ? author.name : '') || channel?.name || '',
      videoCountText: text(node.video_count) || text(node.video_count_short),
      thumbnail: pickImage(node.thumbnails, 320)
    }
  }
  if (!node.is(YTNodes.LockupView) || !PLAYLIST_CARD_TYPES.has(node.content_type) || !isPlaylistId(node.content_id)) {
    return undefined
  }
  const stack = node.content_image?.is(YTNodes.CollectionThumbnailView) ? node.content_image.primary_thumbnail : node.content_image
  const image = stack?.is(YTNodes.ThumbnailView) ? stack : undefined
  const badges: string[] = []
  for (const overlay of image?.overlays ?? []) {
    if (overlay.is(YTNodes.ThumbnailBottomOverlayView, YTNodes.ThumbnailOverlayBadgeView)) {
      badges.push(...overlay.badges.map((badge) => (badge.text ?? '').trim()))
    }
  }
  // The first text under the title that leads to a channel names the playlist's channel.
  let owner: { id: string; name: string } | undefined
  for (const part of (node.metadata?.metadata?.metadata_rows ?? []).flatMap((row) => row.metadata_parts ?? [])) {
    const browseId: unknown = part.text?.endpoint?.payload?.browseId
    if (!owner && typeof browseId === 'string' && browseId.startsWith('UC')) {
      owner = { id: browseId, name: text(part.text) }
    }
  }
  return {
    id: node.content_id,
    title: text(node.metadata?.title),
    channelId: owner?.id ?? channel?.id ?? '',
    channelName: owner?.name ?? channel?.name ?? '',
    videoCountText: badges.find((badge) => VIDEO_COUNT.test(badge)) ?? '',
    thumbnail: pickImage(image?.image, 320)
  }
}

export type PageResults = Pick<SearchPage, 'videos' | 'channels' | 'shorts' | 'playlists'>

/** Adds the results of a later page, leaving out what the earlier pages already hold. */
export function addResults(target: PageResults, more: PageResults): void {
  const seenVideos = new Set([...target.videos, ...target.shorts].map((video) => video.id))
  const seenChannels = new Set(target.channels.map((channel) => channel.id))
  target.videos.push(...more.videos.filter((video) => !seenVideos.has(video.id)))
  target.shorts.push(...more.shorts.filter((video) => !seenVideos.has(video.id)))
  target.channels.push(...more.channels.filter((channel) => !seenChannels.has(channel.id)))
  const seenPlaylists = new Set(target.playlists.map((playlist) => playlist.id))
  target.playlists.push(...more.playlists.filter((playlist) => !seenPlaylists.has(playlist.id)))
}

/**
 * Splits YouTube's search result items into videos, shorts, channels and playlists. Videos inside topic
 * rows and channel rows count as videos, and each video and playlist comes once. Members-only videos,
 * mixes and posts are left out.
 */
export function toResults(nodes: readonly YTNode[]): PageResults {
  const results: PageResults = { videos: [], channels: [], shorts: [], playlists: [] }
  const seen = new Set<string>()
  function addPlaylist(playlist: PlaylistInfo | undefined): void {
    if (playlist && !results.playlists.some((other) => other.id === playlist.id)) {
      results.playlists.push(playlist)
    }
  }
  function add(list: VideoResult[], video: VideoResult | undefined): void {
    if (video && !seen.has(video.id)) {
      seen.add(video.id)
      list.push(video)
    }
  }
  function visit(node: YTNode): void {
    if (node.is(YTNodes.Video)) {
      if (!node.badges.some((badge) => MEMBERS_ONLY_BADGES.has(badge.style ?? ''))) {
        add(opensShort(node.endpoint) ? results.shorts : results.videos, toVideo(node))
      }
    } else if (node.is(YTNodes.GridVideo)) {
      add(opensShort(node.endpoint) ? results.shorts : results.videos, fromGridVideo(node))
    } else if (node.is(YTNodes.LockupView)) {
      if (node.content_type === 'VIDEO') add(results.videos, fromLockup(node))
      else if (node.content_type === 'SHORT') add(results.shorts, fromLockup(node))
      else addPlaylist(toPlaylistCard(node))
    } else if (node.is(YTNodes.Playlist, YTNodes.GridPlaylist)) {
      addPlaylist(toPlaylistCard(node))
    } else if (node.is(YTNodes.ShortsLockupView)) {
      add(results.shorts, fromShortsLockup(node))
    } else if (node.is(YTNodes.Channel)) {
      if (!results.channels.some((channel) => channel.id === node.id)) results.channels.push(toChannel(node))
    } else if (node.is(YTNodes.Shelf)) {
      if (node.content?.is(YTNodes.VerticalList, YTNodes.HorizontalList)) node.content.items.forEach(visit)
    } else if (node.is(YTNodes.GridShelfView)) {
      node.contents.forEach(visit)
    }
  }
  nodes.forEach(visit)
  return results
}

/** Parses raw search result items, as YouTube sends them. */
export function parseRawItems(items: unknown[]): YTNode[] {
  return [...Parser.parseArray(items as Parameters<typeof Parser.parseArray>[0])]
}

/** Parses raw search result items, as YouTube sends them, into videos, shorts, channels and playlists. */
export function parseRawResults(items: unknown[]): PageResults {
  return toResults(parseRawItems(items))
}

/** A page of search results that can load its next page, as YouTube's search gives it. */
export interface SearchFeed {
  readonly results?: readonly YTNode[] | null
  readonly has_continuation: boolean
  getContinuation(): Promise<SearchFeed>
}

/** A page with what the next pages added to fill it, and the last page taken, which loads what comes after. */
export interface FilledPage {
  results: PageResults
  last: SearchFeed
}

/**
 * A page of results, filled with up to FILL_PAGES next pages while it has fewer than FILL_COUNT videos,
 * channels and playlists. A search for shorts counts its shorts too. A next page that fails to load ends the filling;
 * what comes after it can still be loaded.
 */
export async function fillPage(first: SearchFeed, countShorts = false): Promise<FilledPage> {
  const results = toResults(first.results ?? [])
  const count = (): number => results.videos.length + results.channels.length + results.playlists.length + (countShorts ? results.shorts.length : 0)
  let last = first
  for (let taken = 0; taken < FILL_PAGES && last.has_continuation && count() < FILL_COUNT; taken++) {
    let next: SearchFeed
    try {
      next = await last.getContinuation()
    } catch {
      break
    }
    addResults(results, toResults(next.results ?? []))
    last = next
  }
  return { results, last }
}

export interface Searcher {
  search(request: SearchRequest): Promise<SearchPage>
}

export function createSearcher(getInnertube: () => Promise<Innertube>): Searcher {
  /**
   * For each unfinished search, its last page, whether it is a search for shorts, and its next page,
   * which starts loading as soon as the page is handed out.
   */
  const pending = new Map<string, { last: SearchFeed; countShorts: boolean; next: Promise<FilledPage> }>()

  /** The next page, loading. A failure is kept for the one who asks for the page. */
  function nextPage(last: SearchFeed, countShorts: boolean): Promise<FilledPage> {
    const next = last.getContinuation().then((feed) => fillPage(feed, countShorts))
    next.catch(() => undefined)
    return next
  }

  function remember(last: SearchFeed, countShorts: boolean): string | undefined {
    if (!last.has_continuation) return undefined
    const token = randomUUID()
    pending.set(token, { last, countShorts, next: nextPage(last, countShorts) })
    for (const oldest of pending.keys()) {
      if (pending.size <= REMEMBERED_SEARCHES) break
      pending.delete(oldest)
    }
    return token
  }

  async function run(request: SearchRequest): Promise<{ page: FilledPage; countShorts: boolean }> {
    if (request.continuation) {
      const token = request.continuation
      const previous = pending.get(token)
      if (!previous) {
        throw new Error(SEARCH_EXPIRED_MESSAGE)
      }
      // A next page that failed to load is loaded once more.
      const page = await previous.next.catch(() => {
        previous.next = nextPage(previous.last, previous.countShorts)
        return previous.next
      })
      // The token goes once its page has loaded, so a page that failed can be asked for again.
      pending.delete(token)
      return { page, countShorts: previous.countShorts }
    }
    const countShorts = request.filter === 'shorts'
    const search: YT.Search = await (await getInnertube()).search(request.query, FILTER_OPTIONS[request.filter])
    return { page: await fillPage(search, countShorts), countShorts }
  }

  return {
    async search(request) {
      const { page, countShorts } = await run(request)
      return { ...page.results, continuation: remember(page.last, countShorts) }
    }
  }
}
