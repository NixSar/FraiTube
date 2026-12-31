import { ipcMain, session, type Session } from 'electron'
import { createYoutube, type MintPoToken } from '@fraitube/youtube'
import { isPlaylistId, isVideoId } from '@fraitube/youtube/ids'
import { VISION_USER_AGENT } from '@fraitube/youtube/visionPro'
import { isChannelId } from '@fraitube/subscriptions'
import {
  IpcChannel,
  isChannelVideosRequest,
  isCommentsRequest,
  isPlaylistRequest,
  isProxyRequest,
  isReloadToken,
  isSearchRequest,
  isSuggestionText,
  isTrackId,
  type ProxyResponse
} from '../shared/bridge'
import { logged, loggingFetch, type LogWriter } from '../shared/log'
import { playbackOutcome } from '../shared/logTexts'
import type { WayChoices } from '../shared/waySettings'
import { fromAppWindow } from './appWindow'
import {
  CAPTION_URL_PATTERNS,
  captionRequestHeaders,
  isCaptionUrl,
  isPageUrl,
  PAGE_URL_PATTERNS,
  pageRequestHeaders,
  YOUTUBE_ACCEPT_LANGUAGES
} from './headers'
import { createPhoneVisits } from './phone'
import { createPlaybackCache } from './playbackCache'
import { createDesktopMinter, createPhoneMinter } from './potoken'

/**
 * All YouTube traffic goes through Chromium's network stack on in-memory sessions
 * that never keep cookies. Every way of reaching YouTube has a session of its own.
 */
function createPlainSession(name: string, userAgent: string): Session {
  const youtubeSession = session.fromPartition(name, { cache: false })
  youtubeSession.setUserAgent(userAgent, YOUTUBE_ACCEPT_LANGUAGES)
  youtubeSession.setPermissionCheckHandler(() => false)
  youtubeSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  youtubeSession.webRequest.onHeadersReceived(({ responseHeaders }, callback) => {
    const headers = { ...responseHeaders }
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() === 'set-cookie') {
        delete headers[name]
      }
    }
    callback({ responseHeaders: headers })
  })
  return youtubeSession
}

/** The session of the desktop site, whose pages and subtitles are asked for as a browser asks for them. */
function createDesktopSession(userAgent: string): Session {
  const youtubeSession = createPlainSession('youtube', userAgent)
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  // A session has one header listener, so it handles both kinds of request.
  const urls = [...PAGE_URL_PATTERNS, ...CAPTION_URL_PATTERNS]
  youtubeSession.webRequest.onBeforeSendHeaders({ urls }, ({ url, requestHeaders }, callback) => {
    if (isPageUrl(url)) {
      callback({ requestHeaders: pageRequestHeaders(requestHeaders, timeZone) })
    } else if (isCaptionUrl(url)) {
      callback({ requestHeaders: captionRequestHeaders(requestHeaders) })
    } else {
      callback({ requestHeaders })
    }
  })
  return youtubeSession
}

/** What other main process modules use of the YouTube connection. */
export interface YoutubeAccess {
  fetch: typeof fetch
  getChannelIcon(channelId: string): Promise<string>
}

/** Registers the YouTube handlers and returns what other main process modules use of the connection. */
export function registerNetworkHandlers(userAgent: string, log: LogWriter, choices: WayChoices): YoutubeAccess {
  const fetchThrough = (through: Session, part: string): typeof fetch =>
    loggingFetch((input, init) => through.fetch(input instanceof URL ? input.href : input, init), log, part)
  const youtubeFetch = fetchThrough(createDesktopSession(userAgent), 'net-desktop')
  const phone = createPhoneVisits(process.versions.chrome, (fetcher) => loggingFetch(fetcher, log, 'net-mobile'))
  /** A token maker that writes how each token went. */
  const loggedMinter = (mint: MintPoToken): MintPoToken => (request) => logged(log, 'token', 'Playback token', () => mint(request))
  const youtube = createYoutube({
    ...choices,
    log: (message) => log.write('info', 'youtube', message),
    connections: {
      desktop: {
        userAgent,
        fetch: youtubeFetch,
        mintPoToken: loggedMinter(createDesktopMinter(userAgent))
      },
      mobile: {
        userAgent: phone.userAgent,
        fetch: phone.fetch,
        visits: phone,
        mintPoToken: loggedMinter(createPhoneMinter(process.versions.chrome))
      },
      vision: {
        userAgent: VISION_USER_AGENT,
        fetch: fetchThrough(createPlainSession('youtube-vision', VISION_USER_AGENT), 'net-vision')
      }
    }
  })
  youtube.startSession()

  ipcMain.handle(IpcChannel.fetch, async (event, request: unknown): Promise<ProxyResponse> => {
    if (!fromAppWindow(event) || !isProxyRequest(request)) {
      throw new Error('Request refused')
    }

    const response = await youtube.fetchStream(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body
    })

    return {
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers],
      body: new Uint8Array(await response.arrayBuffer())
    }
  })

  const playbacks = createPlaybackCache((videoId, onDetails, streamRefused) =>
    logged(log, 'playback', `Playback data for ${videoId}`, () => youtube.getPlayback(videoId, onDetails, streamRefused), playbackOutcome),
  Date.now, choices.way)
  const isFlag = (value: unknown): boolean => value === undefined || typeof value === 'boolean'
  ipcMain.handle(IpcChannel.playback, (event, videoId: unknown, fresh: unknown, streamRefused: unknown) => {
    if (!fromAppWindow(event) || !isVideoId(videoId) || !isFlag(fresh) || !isFlag(streamRefused)) {
      throw new Error('Request refused')
    }
    return playbacks.get(videoId, fresh === true, streamRefused === true)
  })

  ipcMain.handle(IpcChannel.videoDetails, (event, videoId: unknown) => {
    if (!fromAppWindow(event) || !isVideoId(videoId)) {
      throw new Error('Request refused')
    }
    return playbacks.details(videoId)
  })

  ipcMain.handle(IpcChannel.refreshPoToken, (event, videoId: unknown) => {
    if (!fromAppWindow(event) || !isVideoId(videoId)) {
      throw new Error('Request refused')
    }
    return youtube.refreshPoToken(videoId)
  })

  ipcMain.handle(IpcChannel.search, (event, request: unknown) => {
    if (!fromAppWindow(event) || !isSearchRequest(request)) {
      throw new Error('Request refused')
    }
    return youtube.search({ query: request.query.trim(), filter: request.filter, continuation: request.continuation })
  })

  ipcMain.handle(IpcChannel.searchSuggestions, (event, text: unknown) => {
    if (!fromAppWindow(event) || !isSuggestionText(text)) {
      throw new Error('Request refused')
    }
    return youtube.getSearchSuggestions(text)
  })

  ipcMain.handle(IpcChannel.channelVideos, (event, request: unknown) => {
    if (!fromAppWindow(event) || !isChannelVideosRequest(request) || !isChannelId(request.channelId)) {
      throw new Error('Request refused')
    }
    return youtube.getChannelVideos({ channelId: request.channelId, query: request.query?.trim(), tab: request.tab, continuation: request.continuation })
  })

  ipcMain.handle(IpcChannel.playlist, (event, request: unknown) => {
    if (!fromAppWindow(event) || !isPlaylistRequest(request) || !isPlaylistId(request.playlistId)) {
      throw new Error('Request refused')
    }
    return youtube.getPlaylist({ playlistId: request.playlistId, continuation: request.continuation })
  })

  ipcMain.handle(IpcChannel.captions, (event, videoId: unknown, trackId: unknown) => {
    if (!fromAppWindow(event) || !isVideoId(videoId) || !isTrackId(trackId)) {
      throw new Error('Request refused')
    }
    return youtube.getCaptions(videoId, trackId)
  })

  ipcMain.handle(IpcChannel.comments, (event, request: unknown) => {
    if (!fromAppWindow(event) || !isCommentsRequest(request) || !isVideoId(request.videoId)) {
      throw new Error('Request refused')
    }
    return youtube.getComments({ videoId: request.videoId, sort: request.sort, continuation: request.continuation })
  })

  ipcMain.handle(IpcChannel.reloadStreaming, (event, videoId: unknown, reloadToken: unknown) => {
    if (!fromAppWindow(event) || !isVideoId(videoId) || !isReloadToken(reloadToken)) {
      throw new Error('Request refused')
    }
    return youtube.reloadStreaming(videoId, reloadToken)
  })

  return { fetch: youtubeFetch, getChannelIcon: (channelId) => youtube.getChannelIcon(channelId) }
}
