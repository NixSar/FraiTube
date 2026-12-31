import { runInNewContext } from 'node:vm'
import { Constants, Innertube, Platform, Player, Session, Utils } from 'youtubei.js'
import { captionFetcher, loadCaptions, readCaptionTracks, type CaptionSource } from './captions'
import { createInnertubeLoader, createVisitorClient } from './innertube'
import { parseWatchPage, type YtConfig } from './page'
import { createPageLoader, PageRefused, type Site } from './pageLoader'
import { playerRequestBody } from './playerRequest'
import { isPlayerResponse, readPlayback, readDetails, requestWatchData, type RawPlayerResponse } from './playerResponse'
import type { CaptionCue, ClientInfo, PoTokenRequest, StreamingReload } from './types'
import { createVisitor, visitorHeader } from './visitor'
import { createVisitorKeeper, type VisitorOptions } from './visitorRule'
import type { Connection, FetchFunction, LoadedVideo, VideoEvents, Way } from './way'

type Context = Session['context']

/** What sets one of YouTube's sites apart from another. */
export interface SiteProfile {
  addresses: Site
  /**
   * Whether searches, channels and playlists are asked with the settings of the site's own home page.
   * Without it they are asked with the settings any browser on a computer has.
   */
  searchesAsPage: boolean
  /** For a site that lays its answers out in its own manner: turns them, and those a fetch gets, into the desktop site's. */
  layout?: { data(answer: unknown): unknown; fetch(fetcher: FetchFunction): FetchFunction }
  /** What the site's requests say about the browser and the open video or, without one, the home page, beside what the page gives. */
  context?: (videoId?: string) => Record<string, unknown>
  /** What the site's player request adds about the open video. */
  contentContext?: (videoId: string) => Record<string, unknown>
}

/** What a loaded video's further requests need. */
interface PlayerState {
  videoId: string
  fetch: FetchFunction
  /** What the video's token was minted from, so a rejected token can be replaced. */
  tokenRequest: PoTokenRequest
  captions: CaptionSource[]
  session: Session
  player: Player
  poToken: string
  /** The playback nonce, kept for the whole playback as on youtube.com. */
  cpn: string
}

const DECIPHER_TIMEOUT_MS = 5000

// The player script's n and signature functions run in a separate V8 context with no Node access.
Platform.shim.eval = (data) => {
  const sandbox = { URL, URLSearchParams }
  return runInNewContext(`(function () {\n${data.output}\n})()`, sandbox, { timeout: DECIPHER_TIMEOUT_MS }) as Record<string, unknown>
}

function buildSession(ytConfig: YtConfig, fetchFunction: FetchFunction, extraContext: Record<string, unknown> = {}): Session {
  const context = structuredClone(ytConfig['INNERTUBE_CONTEXT']) as Context & { clickTracking?: unknown }
  delete context.clickTracking

  const client = context.client as Context['client'] & Record<string, unknown>
  Object.assign(client, extraContext)
  client['timeZone'] ??= Intl.DateTimeFormat().resolvedOptions().timeZone
  client['utcOffsetMinutes'] ??= -new Date().getTimezoneOffset()
  client['screenDensityFloat'] ??= 1
  client['screenHeightPoints'] ??= 1080
  client['screenPixelDensity'] ??= 1
  client['screenWidthPoints'] ??= 1920

  context.user = { enableSafetyMode: false, lockedSafetyMode: false } as Context['user']

  return new Session(
    context,
    String(ytConfig['INNERTUBE_API_KEY']),
    String(ytConfig['INNERTUBE_API_VERSION']),
    0,
    undefined,
    undefined,
    undefined,
    fetchFunction
  )
}

function readClientInfo(context: Context): ClientInfo {
  const { clientName, clientVersion, osName, osVersion } = context.client
  const id = (Constants.CLIENT_NAME_IDS as Record<string, string>)[clientName]
  if (!id) {
    throw new Error(`Unknown client name ${clientName}`)
  }
  return { clientName: Number(id), clientVersion, osName, osVersion }
}

/** A way that plays videos as a browser plays them on one of YouTube's sites, with the site's page, player script and token. */
export function createSiteWay(site: SiteProfile, connection: Connection, numbers: VisitorOptions): Way {
  const { userAgent, visits, mintPoToken = () => Promise.reject(new Error('This app makes no playback tokens')) } = connection
  const players = new Map<string, Promise<Player>>()

  async function fetchPage(pageFetch: FetchFunction, url: string): Promise<string> {
    const headers = { 'accept-language': 'en-US', 'user-agent': userAgent, ...visitorHeader(visitor.number) }
    const response = await pageFetch(url, { headers }).catch((error: unknown) => {
      // The Android side does not follow YouTube to its captcha page.
      throw error instanceof Error && error.message.startsWith('Redirect refused') ? new PageRefused(error.message) : error
    })
    if (!response.ok) {
      const message = `Page request failed with status ${response.status}`
      throw response.status < 500 ? new PageRefused(message) : new Error(message)
    }
    return response.text()
  }

  /** A fetch for one visit to the site, whose answers the readers understand. */
  function openVisit(): FetchFunction {
    const visit = visits?.openVisit() ?? connection.fetch
    return site.layout?.fetch(visit) ?? visit
  }

  /** The settings of a page the visitor in use was given, which searches are asked with. */
  let settings: YtConfig | undefined
  let pageClient: Promise<Innertube> | undefined

  async function openHomePage(): Promise<YtConfig> {
    settings = parseWatchPage(await fetchPage(openVisit(), site.addresses.home)).ytConfig
    return settings
  }

  // While the number is kept, every request comes as one visitor, searches included, so it comes from the home page.
  const visitor = createVisitor(openHomePage)
  const keeper = createVisitorKeeper(numbers, () => {
    visitor.forget()
    visits?.forgetVisitor()
    settings = undefined
    pageClient = undefined
  })
  const pages = createPageLoader((url) => fetchPage(connection.fetch, url), site.addresses, () => {
    keeper.refused()
    // The video loading now is the first one of the new number.
    keeper.videoStarts()
  })
  const newForEveryVideo = (): boolean => numbers.rule() === 'everyVideo'
  const visitorClient = createVisitorClient(connection.fetch, userAgent, visitor)
  /** For searches while every video has a number of its own, so nothing ties them to a video. */
  const separateClient = createInnertubeLoader(connection.fetch, userAgent)

  /** The client made with the settings of the visitor's page. After a refusal the home page gives new ones. */
  function openPageClient(): Promise<Innertube> {
    if (!pageClient) {
      const opening = (async () => new Innertube(buildSession(settings ?? await openHomePage(), openVisit(), site.context?.())))()
      opening.catch(() => {
        if (pageClient === opening) pageClient = undefined
      })
      pageClient = opening
    }
    return pageClient
  }

  async function innertube(): Promise<Innertube> {
    if (!site.searchesAsPage) {
      return newForEveryVideo() ? separateClient() : visitorClient()
    }
    await visitor.open()
    return openPageClient()
  }

  function getPlayer(playerId: string | undefined, playerFetch: FetchFunction): Promise<Player> {
    const key = playerId ?? ''
    let player = players.get(key)
    if (!player) {
      player = Player.create(undefined, playerFetch, undefined, playerId)
      player.catch(() => players.delete(key))
      players.set(key, player)
    }
    return player
  }

  async function requestPlayer(video: Pick<PlayerState, 'videoId' | 'session' | 'player' | 'poToken'>, reloadToken?: string): Promise<RawPlayerResponse> {
    const result = await video.session.actions.execute(
      '/player',
      playerRequestBody(video.videoId, video.player.signature_timestamp, video.poToken, reloadToken, site.contentContext?.(video.videoId))
    )
    return result.data as RawPlayerResponse
  }

  async function streamingUrl(video: PlayerState, url: string): Promise<string> {
    const deciphered = new URL(await video.player.decipher(url))
    deciphered.searchParams.set('alr', 'yes')
    deciphered.searchParams.set('cpn', video.cpn)
    return deciphered.toString()
  }

  async function refreshPoToken(video: PlayerState): Promise<string> {
    video.poToken = await mintPoToken(video.tokenRequest)
    video.player.po_token = video.poToken
    return video.poToken
  }

  async function reloadStreaming(video: PlayerState, reloadToken?: string): Promise<StreamingReload> {
    const response = await requestPlayer(video, reloadToken)
    const abrUrl = response.streamingData?.serverAbrStreamingUrl
    const ustreamerConfig = response.playerConfig?.mediaCommonConfig?.mediaUstreamerRequestConfig?.videoPlaybackUstreamerConfig
    if (!abrUrl || !ustreamerConfig) {
      throw new Error(response.playabilityStatus?.reason ?? 'YouTube sent no streaming data')
    }
    return { serverAbrStreamingUrl: await streamingUrl(video, abrUrl), ustreamerConfig }
  }

  async function getCaptions(video: PlayerState, trackId: string): Promise<CaptionCue[]> {
    const track = video.captions.find((caption) => caption.id === trackId)
    if (!track) {
      throw new Error('This subtitle track is not available')
    }
    return loadCaptions(captionFetcher(video.fetch, userAgent), track.url, video.poToken, () => refreshPoToken(video))
  }

  async function loadVideo(videoId: string, events: VideoEvents): Promise<LoadedVideo> {
    keeper.videoStarts()
    // A video with a number of its own gets it from its watch page.
    if (!newForEveryVideo()) {
      await visitor.open()
    }
    const visit = openVisit()
    const page = await pages.load(videoId, (url) => fetchPage(visit, url))
    visitor.meet(page.ytConfig)
    settings ??= page.ytConfig
    let watchData = page.initialData !== undefined && site.layout ? site.layout.data(page.initialData) : page.initialData
    const session = buildSession(page.ytConfig, visit, site.context?.(videoId))
    const pageResponse = isPlayerResponse(page.playerResponse) ? page.playerResponse : undefined
    // The watch page names the video and holds its watch data, so they show while the token is minted.
    if (watchData !== undefined) {
      events.onWatchData(session, watchData)
      if (pageResponse?.videoDetails) {
        events.onDetails?.(readDetails(videoId, pageResponse, watchData))
      }
    }
    const player = await getPlayer(page.playerId, visit)

    const tokenRequest: PoTokenRequest = {
      videoId,
      context: session.context,
      initialAttestationData: page.initialAttestationData,
      ytConfig: page.ytConfig
    }
    const poToken = await mintPoToken(tokenRequest)
    player.po_token = poToken

    // YouTube answers streams started from the watch page's own player response with 403, so the
    // streaming data always comes from a request that carries the token.
    const response = await requestPlayer({ videoId, session, player, poToken })

    const captions = readCaptionTracks(
      response.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [],
      session.context.client.clientName
    )
    if (watchData === undefined) {
      watchData = await requestWatchData(session, videoId)
      events.onWatchData(session, watchData)
    }
    const video: PlayerState = {
      videoId,
      fetch: visit,
      tokenRequest,
      captions,
      session,
      player,
      poToken,
      cpn: Utils.generateRandomString(16)
    }

    const playback = readPlayback(videoId, response, watchData, captions)

    const abrUrl = response.streamingData?.serverAbrStreamingUrl
    const ustreamerConfig = response.playerConfig?.mediaCommonConfig?.mediaUstreamerRequestConfig?.videoPlaybackUstreamerConfig
    if (playback.status === 'OK' && abrUrl && ustreamerConfig) {
      playback.sabr = {
        serverAbrStreamingUrl: await streamingUrl(video, abrUrl),
        ustreamerConfig,
        clientInfo: readClientInfo(session.context),
        poToken,
        formats: response.streamingData?.adaptiveFormats ?? []
      }
    }

    return {
      playback,
      refreshPoToken: () => refreshPoToken(video),
      reloadStreaming: (reloadToken) => reloadStreaming(video, reloadToken),
      getCaptions: (trackId) => getCaptions(video, trackId)
    }
  }

  return { innertube, loadVideo, visitorRefused: () => keeper.refused() }
}
