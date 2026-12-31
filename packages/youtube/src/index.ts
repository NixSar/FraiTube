import type { Innertube } from 'youtubei.js'
import { isBotCheck } from './botCheck'
import { createChannelReader } from './channel'
import { readChannelIcon } from './channelIcon'
import { createCommentReader } from './commentReader'
import { createFailover } from './failover'
import { isVideoId } from './ids'
import { PageRefused } from './pageLoader'
import { createPlaylistReader } from './playlist'
import { remember } from './remember'
import { createSearcher } from './search'
import { suggestSearches } from './suggestions'
import type {
  CaptionCue,
  ChannelVideosPage,
  ChannelVideosRequest,
  CommentPage,
  CommentsRequest,
  PlaylistPage,
  PlaylistRequest,
  SearchPage,
  SearchRequest,
  StreamingReload,
  VideoDetails,
  VideoPlayback
} from './types'
import type { VisitorRule } from './visitorRule'
import type { Connection, FetchFunction, LoadedVideo, Way } from './way'
import { WAY_LIST, wayLabel, wayOfStream, type WayName } from './wayList'
import { WAYS } from './ways'

export type * from './types'
export type { VisitorRule } from './visitorRule'
export type { Connection, PhoneVisits } from './way'
export type { WayName } from './wayList'

export interface YoutubeOptions {
  /** What the app reaches YouTube with, for each way it offers. */
  connections: Partial<Record<WayName, Connection>>
  /** The way tried first. It is read at every request, so a changed way counts from the next one. */
  way: () => WayName
  /** The order the ways are tried in after the first one. A way that is not named comes last. */
  order?: readonly WayName[]
  /** How often a refused video is tried in a way, for the ways where it is not twice. */
  tries?: Partial<Record<WayName, number>>
  /** When a way's visitor number changes. Without it a number is kept until YouTube refuses it. */
  visitorRule?: (way: WayName) => VisitorRule
  /** Hears which way each video takes, what YouTube refused and when a visitor number changes. */
  log?: (message: string) => void
}

export interface YoutubeClient {
  /**
   * Loads a video. `onDetails` gets its details as soon as its watch page is read, before the video
   * can play, and from then on its comments load; when the watch page gives no details, it is not called.
   * While YouTube refuses the video it is asked for again as a new visitor, then through the next
   * way, until it plays or every way was refused. `streamRefused` says that YouTube refused the stream
   * of the video as it was loaded before, which counts as a refusal of that way.
   */
  getPlayback(videoId: string, onDetails?: (details: VideoDetails) => void, streamRefused?: boolean): Promise<VideoPlayback>
  /** Mints a fresh token for a video loaded earlier with getPlayback. */
  refreshPoToken(videoId: string): Promise<string>
  /** Searches YouTube, or loads the next page of an earlier search. */
  search(request: SearchRequest): Promise<SearchPage>
  /** Sets up the session that search and channel pages use, so the first search does not wait for it. */
  startSession(): void
  /** The searches YouTube suggests for a typed text; none for empty text or text over 200 characters. */
  getSearchSuggestions(text: string): Promise<string[]>
  /** Loads one caption track of a video loaded earlier with getPlayback. */
  getCaptions(videoId: string, trackId: string): Promise<CaptionCue[]>
  /** Loads comments, more comments or replies of a video loaded earlier with getPlayback, or whose details it gave. */
  getComments(request: CommentsRequest): Promise<CommentPage>
  /** The icon of a channel, or an empty string when YouTube gives none. */
  getChannelIcon(channelId: string): Promise<string>
  /** A channel and its videos newest first, or its videos that match a search, or the next page of either. */
  getChannelVideos(request: ChannelVideosRequest): Promise<ChannelVideosPage>
  /** A playlist and its videos in the playlist's order, or the next page of them. */
  getPlaylist(request: PlaylistRequest): Promise<PlaylistPage>
  /** Asks a video server for a stream, as the visitor its address was given to. */
  fetchStream: FetchFunction
  /** Fresh streaming data for a video loaded earlier with getPlayback, when its SABR server asks for it. */
  reloadStreaming(videoId: string, reloadToken?: string): Promise<StreamingReload>
}

/** Shown when every way was refused and YouTube gave no reason of its own. */
const ALL_REFUSED = 'YouTube refused this video in every way FraiTube can ask for it.'

export function createYoutube(options: YoutubeOptions): YoutubeClient {
  const ways = new Map<WayName, Way>()
  // A loaded video keeps the way it came in, whichever way is in use later.
  const loaded = new Map<string, LoadedVideo & { way: WayName }>()
  const commentReader = createCommentReader()
  const log = options.log ?? (() => undefined)
  const offered = [...new Set([...options.order ?? [], ...WAY_LIST.map((way) => way.name)])].filter((name) => options.connections[name])
  const failover = createFailover(options.way, offered, options.tries)

  function wayNamed(name: WayName): Way {
    let way = ways.get(name)
    if (!way) {
      const connection = options.connections[name]
      if (!connection) {
        throw new Error(`This app cannot reach YouTube through "${name}"`)
      }
      way = WAYS[name](connection, {
        rule: () => options.visitorRule?.(name) ?? 'keep',
        onChange: (reason) => log(`${wayLabel(name)}: new visitor number, since ${reason}`)
      })
      ways.set(name, way)
    }
    return way
  }

  // Every search, channel page and playlist keeps the client it began with, so its next pages come the same way.
  const getInnertube = async (): Promise<Innertube> => wayNamed(failover.current()).innertube()

  const searcher = createSearcher(getInnertube)
  const channels = createChannelReader(getInnertube)
  const playlists = createPlaylistReader(getInnertube)

  /** YouTube refused a video: the next try comes as a new visitor, or through the next way. */
  function refuse(videoId: string, name: WayName, reason: string): void {
    log(`${wayLabel(name)}: YouTube refused ${videoId} (${reason})`)
    failover.refused(videoId, name)
    wayNamed(name).visitorRefused()
  }

  /** Loads a video through one way. Undefined when YouTube refuses the page, with the reason noted. */
  async function loadThrough(name: WayName, videoId: string, onDetails?: (details: VideoDetails) => void): Promise<VideoPlayback | undefined> {
    let video: LoadedVideo
    try {
      video = await wayNamed(name).loadVideo(videoId, {
        onDetails,
        onWatchData: (session, watchData) => commentReader.ready(videoId, session, watchData)
      })
    } catch (error) {
      if (!(error instanceof PageRefused)) {
        throw error
      }
      refuse(videoId, name, error.message)
      return undefined
    }
    remember(loaded, videoId, { ...video, way: name })
    const { playback } = video
    if (isBotCheck(playback)) {
      refuse(videoId, name, playback.reason ?? playback.status)
    } else if (playback.status === 'OK') {
      log(`${wayLabel(name)}: loaded ${videoId}`)
      failover.worked(name)
    }
    return playback
  }

  async function getPlayback(videoId: string, onDetails?: (details: VideoDetails) => void, streamRefused = false): Promise<VideoPlayback> {
    if (!isVideoId(videoId)) {
      throw new Error('Invalid video ID')
    }
    const before = loaded.get(videoId)
    if (streamRefused && before) {
      refuse(videoId, before.way, 'its stream')
    } else {
      failover.startOver(videoId)
    }
    let refused: VideoPlayback | undefined
    for (let name = failover.wayFor(videoId); name; name = failover.wayFor(videoId)) {
      const playback = await loadThrough(name, videoId, onDetails)
      if (playback && !isBotCheck(playback)) {
        return playback
      }
      refused = playback ?? refused
    }
    log(`YouTube refused ${videoId} in every way`)
    failover.startOver(videoId)
    if (refused) {
      return refused
    }
    throw new Error(ALL_REFUSED)
  }

  function loadedVideo(videoId: string): LoadedVideo {
    const video = loaded.get(videoId)
    if (!video) {
      throw new Error('This video was not loaded')
    }
    return video
  }

  async function getChannelIcon(channelId: string): Promise<string> {
    const innertube = await getInnertube()
    const result = await innertube.actions.execute('/browse', { browseId: channelId })
    return readChannelIcon(result.data)
  }

  return {
    getPlayback,
    fetchStream(input, init) {
      const way = wayOfStream(input instanceof Request ? input.url : String(input))
      const connection = options.connections[way ?? failover.current()] ?? options.connections[failover.current()]
      return connection ? connection.fetch(input, init) : Promise.reject(new Error('This stream belongs to no way of reaching YouTube'))
    },
    refreshPoToken: async (videoId) => loadedVideo(videoId).refreshPoToken(),
    async getCaptions(videoId, trackId) {
      const video = loaded.get(videoId)
      if (!video) {
        throw new Error('This subtitle track is not available')
      }
      return video.getCaptions(trackId)
    },
    getComments: (request) => commentReader.comments(request),
    getChannelIcon,
    getChannelVideos: (request) => channels.videos(request),
    getPlaylist: (request) => playlists.videos(request),
    reloadStreaming: async (videoId, reloadToken) => loadedVideo(videoId).reloadStreaming(reloadToken),
    search: (request) => searcher.search(request),
    startSession() {
      // A failed start is tried again by the first search, which then reports it.
      getInnertube().catch(() => undefined)
    },
    getSearchSuggestions: (text) => suggestSearches(getInnertube, text)
  }
}
