import { MOBILE_ORIGIN } from './mobileSite'
import { requestParts, type SendRequest } from './request'

// Videos are played as Chrome on a phone sees YouTube's mobile site. These are the headers and
// cookies Chrome sends for each kind of request; the browser name itself is set by each app.

export interface Brand {
  brand: string
  version: string
}

type HeaderValues = Record<string, string>

const DESKTOP_ORIGIN = 'https://www.youtube.com'
const LANGUAGES = 'en-US,en;q=0.9'
const PAGE_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7'

/** Headers kept for the mobile site; any other host gets only the content type. */
const KEPT_HEADERS = ['content-type', 'x-goog-visitor-id', 'x-youtube-client-name', 'x-youtube-client-version', 'x-goog-api-key', 'x-user-agent']

/** The brands of Chrome of the web view's own version. */
export function phoneBrands(own: readonly Brand[]): Brand[] {
  return own.map(({ brand, version }) => ({ brand: brand === 'Android WebView' ? 'Google Chrome' : brand, version }))
}

/** The brands this page's web view gives itself. */
export function ownBrands(): Brand[] {
  return (navigator as Navigator & { userAgentData?: { brands: Brand[] } }).userAgentData?.brands ?? []
}

/** The address on the mobile site, for an address on the desktop site; any other address stays. */
export function phoneUrl(url: string): string {
  return url.startsWith(`${DESKTOP_ORIGIN}/`) ? MOBILE_ORIGIN + url.slice(DESKTOP_ORIGIN.length) : url
}

/** True for the video's page and player request, which YouTube judges a browser by. */
export function isPageOrPlayer(url: string): boolean {
  return isPage(url) || url.startsWith(`${MOBILE_ORIGIN}/youtubei/v1/player?`)
}

function isPage(url: string): boolean {
  return url === `${MOBILE_ORIGIN}/` || url.startsWith(`${MOBILE_ORIGIN}/watch?`)
}

/** The headers Chrome on a phone sends for an address on YouTube's mobile site, or for a request made from its pages. */
export function phoneHeaders(url: string, given: HeaderValues, brands: readonly Brand[], cookies: string, referer = `${MOBILE_ORIGIN}/`): HeaderValues {
  const own = url.startsWith(`${MOBILE_ORIGIN}/`)
  const common: HeaderValues = {
    'sec-ch-ua': brands.map(({ brand, version }) => `"${brand}";v="${version}"`).join(', '),
    'sec-ch-ua-mobile': '?1',
    'sec-ch-ua-platform': '"Android"',
    'accept-language': LANGUAGES,
    ...(own && cookies ? { cookie: cookies } : {})
  }
  if (isPage(url)) {
    return {
      ...common,
      'upgrade-insecure-requests': '1',
      accept: PAGE_ACCEPT,
      'sec-fetch-site': 'none',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-user': '?1',
      'sec-fetch-dest': 'document',
      priority: 'u=0, i'
    }
  }
  const site = own ? 'same-origin' : 'cross-site'
  if (url.startsWith('https://www.google.com/js/') || url.startsWith(`${MOBILE_ORIGIN}/s/`)) {
    return { ...common, accept: '*/*', 'sec-fetch-site': site, 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script', referer: own ? referer : `${MOBILE_ORIGIN}/`, priority: 'u=1' }
  }
  const kept = Object.fromEntries(Object.entries(given).filter(([name]) => name === 'content-type' || own && KEPT_HEADERS.includes(name)))
  return {
    ...common,
    ...kept,
    ...(kept['x-youtube-client-version'] ? { 'x-youtube-bootstrap-logged-in': 'false' } : {}),
    accept: '*/*',
    origin: MOBILE_ORIGIN,
    'sec-fetch-site': site,
    'sec-fetch-mode': own ? 'same-origin' : 'cors',
    'sec-fetch-dest': 'empty',
    // Another site is told only where the request comes from, not which video is open.
    referer: own ? referer : `${MOBILE_ORIGIN}/`,
    priority: 'u=1, i'
  }
}

/** Takes over the cookies an answer sets, and drops the ones it takes back. */
function keepCookies(jar: Map<string, string>, response: Response): void {
  const values = response.headers.get('x-fraitube-cookie')
  for (const value of values ? values.split(', ') : []) {
    const [pair = '', ...rest] = decodeURIComponent(value).split(';')
    const at = pair.indexOf('=')
    const name = pair.slice(0, at).trim()
    const expires = rest.map((part) => part.trim()).find((part) => part.toLowerCase().startsWith('expires='))?.slice('expires='.length)
    if (expires && Date.parse(expires) < Date.now()) {
      jar.delete(name)
    } else if (at > 0) {
      jar.set(name, pair.slice(at + 1).trim())
    }
  }
}

/** The cookies of a new visitor: consent already given, and the time zone. */
export function newCookies(timeZone: string): Map<string, string> {
  return new Map([['SOCS', 'CAI'], ['PREF', `tz=${timeZone.replaceAll('/', '.')}`]])
}

/**
 * A fetch for one visit to YouTube's mobile site. It sends the cookies in `jar` and keeps the ones
 * YouTube sets in it, so visits with the same jar come as the same visitor.
 */
export function createVisit(send: SendRequest, brands: readonly Brand[], jar: Map<string, string>): typeof fetch {
  let page: string | undefined
  return async (input, init) => {
    const parts = await requestParts(input, init)
    const url = phoneUrl(parts.url)
    if (isPage(url)) {
      page = url
    }
    const cookies = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
    const response = await send(url, parts.init, (address, given) =>
      phoneHeaders(address, given, brands, cookies, page))
    if (url.startsWith(`${MOBILE_ORIGIN}/`)) {
      keepCookies(jar, response)
    }
    return response
  }
}
