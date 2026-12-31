import { session, type Session } from 'electron'
import type { PhoneVisits } from '@fraitube/youtube'
import { createVisit, newCookies, type Brand } from '@fraitube/youtube/phoneBrowser'
import { plainHeaders, type SendRequest } from '@fraitube/youtube/request'
import { YOUTUBE_ACCEPT_LANGUAGES } from './headers'

// The mobile site is visited as Chrome on a phone sees it, with the version of the Chromium inside this app.

/** Carries the headers a request is to leave with, as JSON, since Chromium sets some of them itself. */
const HEADERS_HEADER = 'x-fraitube-headers'
/** Carries the cookies an answer sets, which a page's own code cannot read. */
const COOKIE_HEADER = 'x-fraitube-cookie'

/** What a common phone's browser tells about its screen, held upright. */
export const PHONE_SCREEN = { width: 412, height: 915, density: 2.625 }

/** The name of Chrome on Android, which is "Android 10; K" on every phone. */
export function phoneUserAgent(chromeVersion: string): string {
  return `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${majorOf(chromeVersion)}.0.0.0 Mobile Safari/537.36`
}

/** The brands that Chrome names itself with. */
export function chromeBrands(chromeVersion: string): Brand[] {
  const version = majorOf(chromeVersion)
  return [{ brand: 'Not/A)Brand', version: '24' }, { brand: 'Chromium', version }, { brand: 'Google Chrome', version }]
}

function majorOf(version: string): string {
  return version.split('.')[0] ?? version
}

/** The headers a request leaves with: the ones handed over with it, or its own when it carries none. */
export function handedHeaders(headers: Record<string, string>, userAgent: string): Record<string, string> {
  const handed = headers[HEADERS_HEADER]
  return handed ? { ...(JSON.parse(handed) as Record<string, string>), 'User-Agent': userAgent } : headers
}

/** An answer's headers with its cookies handed over in a header the app reads, so no session keeps them. */
export function withHandedCookies(headers: Record<string, string[]>): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  const cookies: string[] = []
  for (const [name, values] of Object.entries(headers)) {
    if (name.toLowerCase() === 'set-cookie') {
      cookies.push(...values)
    } else {
      result[name] = values
    }
  }
  if (cookies.length > 0) {
    result[COOKIE_HEADER] = [cookies.map(encodeURIComponent).join(', ')]
  }
  return result
}

function createPhoneSession(userAgent: string): Session {
  const created = session.fromPartition('youtube-phone', { cache: false })
  created.setUserAgent(userAgent, YOUTUBE_ACCEPT_LANGUAGES)
  created.setPermissionCheckHandler(() => false)
  created.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  created.webRequest.onBeforeSendHeaders(({ requestHeaders }, callback) => {
    callback({ requestHeaders: handedHeaders(requestHeaders, userAgent) })
  })
  created.webRequest.onHeadersReceived(({ responseHeaders }, callback) => {
    callback({ responseHeaders: withHandedCookies(responseHeaders ?? {}) })
  })
  return created
}

/** Visits YouTube's mobile site as a phone's browser. `wrap` goes around every fetch it gives. */
export function createPhoneVisits(chromeVersion: string, wrap: (fetcher: typeof fetch) => typeof fetch): PhoneVisits & { fetch: typeof fetch; userAgent: string } {
  const userAgent = phoneUserAgent(chromeVersion)
  const brands = chromeBrands(chromeVersion)
  const phoneSession = createPhoneSession(userAgent)
  const send: SendRequest = (url, init, prepare) => phoneSession.fetch(url, {
    method: init?.method,
    body: init?.body,
    signal: init?.signal,
    headers: { [HEADERS_HEADER]: JSON.stringify(prepare(url, plainHeaders(init?.headers))) }
  })

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  // One visitor for all videos, kept in memory only.
  let cookies = newCookies(timeZone)
  const openVisit = (): typeof fetch => wrap(createVisit(send, brands, cookies))
  return {
    userAgent,
    openVisit,
    forgetVisitor() {
      cookies = newCookies(timeZone)
    },
    /** For the video servers, which get no cookies. */
    fetch: openVisit(),
    screen: PHONE_SCREEN
  }
}
