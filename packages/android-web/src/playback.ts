import type { PhoneVisits } from '@fraitube/youtube'
import { createVisit, isPageOrPlayer, newCookies, ownBrands, phoneBrands } from '@fraitube/youtube/phoneBrowser'
import { plainHeaders, type SendRequest } from '@fraitube/youtube/request'
import { runHidden } from './hiddenCalls'
import { createNativeSender, type AppNative } from './native'

/** Makes a request with the web view's own network code, from the hidden page, which sets the browser's headers itself. */
const sendWithWebView: SendRequest = async (url, init) => {
  const body = init?.body == null ? '' : await new Response(init.body).text()
  const task = { url, method: init?.method ?? 'GET', headers: plainHeaders(init?.headers), body }
  const answer = JSON.parse(await runHidden('fetch', JSON.stringify(task))) as { status: number; headers: [string, string][]; body: string }
  return new Response(answer.body, { status: answer.status, headers: answer.headers })
}

/**
 * Plays videos as Chrome on this phone plays them on YouTube's mobile site. On a phone that does not
 * carry Chrome's network code, a video's page and player request go through the web view.
 */
export function createMobilePlayback(native: AppNative, wrap: (fetcher: typeof fetch) => typeof fetch): PhoneVisits & { fetch: typeof fetch } {
  const sendNative = createNativeSender({ request: (details, body) => native.playbackRequest(details, body) }, '/_play/')
  const hasEngine = native.hasNetworkEngine()
  const send: SendRequest = (url, init, prepare) =>
    isPageOrPlayer(url) && !hasEngine ? sendWithWebView(url, init, prepare) : sendNative(url, init, prepare)

  const brands = phoneBrands(ownBrands())
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  // One visitor for all videos, kept in memory only.
  let cookies = newCookies(timeZone)
  const openVisit = (): typeof fetch => wrap(createVisit(send, brands, cookies))
  return {
    openVisit,
    forgetVisitor() {
      cookies = newCookies(timeZone)
    },
    /** For the video servers, which get no cookies. */
    fetch: openVisit(),
    screen: {
      width: Math.min(screen.width, screen.height),
      height: Math.max(screen.width, screen.height),
      density: window.devicePixelRatio
    }
  }
}
