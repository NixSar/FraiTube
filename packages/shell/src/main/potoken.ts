import { join } from 'node:path'
import { session, WebContentsView, type Session, type WebContents } from 'electron'
import type { PoTokenRequest } from '@fraitube/youtube'
import { MOBILE_ORIGIN } from '@fraitube/youtube/mobileSite'
import { YOUTUBE_ACCEPT_LANGUAGES } from './headers'
import { chromeBrands, PHONE_SCREEN, phoneUserAgent } from './phone'

// BotGuard needs a real page with `window` and `document`. It runs in an offscreen view with its own
// in-memory session, so it never shares cookies or storage with the rest of the app. The page claims
// the same browser as the requests of the site it makes tokens for.
// Based on FreeTube's src/main/poTokenGenerator.js.

/** The page tokens for one of YouTube's sites are made in. */
interface TokenPage {
  /** The name of the session the page has for itself. */
  partition: string
  /** The site the page takes the address of. */
  origin: string
  userAgent: string
  width: number
  height: number
  /** Sets the page's own request headers, where Chromium's do not match the site's. */
  prepareSession?(created: Session): void
  /** Loads the empty page and makes it show the browser and screen it claims. */
  open(contents: WebContents, load: () => Promise<void>): Promise<void>
}

const EMPTY_PAGE = '<!DOCTYPE html><html lang="en"><head><meta name="viewport" content="width=device-width"><title></title></head><body></body></html>'

function desktopPage(userAgent: string): TokenPage {
  return {
    partition: 'botguard',
    origin: 'https://www.youtube.com',
    userAgent,
    width: 1920,
    height: 1080,
    prepareSession(created) {
      created.webRequest.onBeforeSendHeaders(
        { urls: ['https://www.google.com/js/*', 'https://www.youtube.com/youtubei/*'] },
        ({ requestHeaders, url }, callback) => {
          if (url.startsWith('https://www.youtube.com/youtubei/')) {
            requestHeaders['Referer'] = 'https://www.youtube.com/'
            requestHeaders['Origin'] = 'https://www.youtube.com'
            requestHeaders['Sec-Fetch-Site'] = 'same-origin'
            requestHeaders['Sec-Fetch-Mode'] = 'same-origin'
            requestHeaders['X-Youtube-Bootstrap-Logged-In'] = 'false'
          } else {
            requestHeaders['Sec-Fetch-Dest'] = 'script'
            requestHeaders['Sec-Fetch-Site'] = 'cross-site'
            requestHeaders['Accept-Language'] = '*'
          }
          callback({ requestHeaders })
        }
      )
    },
    async open(contents, load) {
      contents.debugger.attach()
      await load()
      await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: 1920,
        height: 1080,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: 1920,
        screenHeight: 1080,
        positionX: 0,
        positionY: 0,
        screenOrientation: { type: 'landscapePrimary', angle: 0 }
      })
    }
  }
}

function phonePage(chromeVersion: string): TokenPage {
  const userAgent = phoneUserAgent(chromeVersion)
  const brands = chromeBrands(chromeVersion)
  const { width, height, density } = PHONE_SCREEN
  return {
    partition: 'botguard-phone',
    origin: MOBILE_ORIGIN,
    userAgent,
    width,
    height,
    async open(contents, load) {
      // The browser's name can be set only once there is a page, and counts from the next one.
      await load()
      contents.debugger.attach()
      await contents.debugger.sendCommand('Emulation.setUserAgentOverride', {
        userAgent,
        acceptLanguage: YOUTUBE_ACCEPT_LANGUAGES,
        platform: 'Linux armv81',
        userAgentMetadata: {
          brands,
          fullVersionList: brands.map(({ brand, version }) => ({ brand, version: `${version}.0.0.0` })),
          platform: 'Android',
          platformVersion: '10',
          architecture: '',
          model: 'K',
          mobile: true,
          bitness: '',
          wow64: false
        }
      })
      await load()
      await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: density,
        mobile: true,
        screenWidth: width,
        screenHeight: height,
        positionX: 0,
        positionY: 0,
        screenOrientation: { type: 'portraitPrimary', angle: 0 }
      })
      await contents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    }
  }
}

function createSession(page: TokenPage): Session {
  const created = session.fromPartition(page.partition, { cache: false })
  created.setPermissionCheckHandler(() => false)
  created.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  created.setUserAgent(page.userAgent, YOUTUBE_ACCEPT_LANGUAGES)
  page.prepareSession?.(created)

  created.webRequest.onHeadersReceived({ urls: ['https://*/*'] }, ({ responseHeaders }, callback) => {
    callback({
      responseHeaders: {
        ...responseHeaders,
        'Access-Control-Allow-Origin': ['*'],
        'Access-Control-Allow-Methods': ['GET, HEAD, POST, PUT, DELETE, CONNECT, OPTIONS, TRACE, PATCH']
      }
    })
  })

  created.webRequest.onBeforeRequest({ urls: ['<all_urls>'], types: ['cspReport', 'ping'] }, (_details, callback) => {
    callback({ cancel: true })
  })
  return created
}

async function mint(page: TokenPage, pageSession: Session, request: PoTokenRequest): Promise<string> {
  const view = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'botguard.js'),
      session: pageSession,
      sandbox: true,
      contextIsolation: false,
      nodeIntegration: false,
      offscreen: true,
      backgroundThrottling: false,
      safeDialogs: true,
      v8CacheOptions: 'none'
    }
  })

  const contents = view.webContents
  try {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.setAudioMuted(true)
    view.setBounds({ x: 0, y: 0, width: page.width, height: page.height })
    await page.open(contents, () => contents.loadURL(`data:text/html,${EMPTY_PAGE}`, { baseURLForDataURL: `${page.origin}/` }))

    const token: unknown = await contents.executeJavaScript(`window.fraitubeMintPoToken(${JSON.stringify(request)})`)
    if (typeof token !== 'string' || token === '') {
      throw new Error('BotGuard returned no token')
    }
    return token
  } finally {
    contents.close({ waitForBeforeUnload: false })
  }
}

type MintToken = (request: PoTokenRequest) => Promise<string>

/** Mints a proof of origin token for one video at a time, so the page's session can be cleared between tokens. */
function createMinter(page: TokenPage): MintToken {
  let pageSession: Session | undefined
  let queue: Promise<unknown> = Promise.resolve()

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task)
    queue = result.catch(() => undefined)
    return result
  }

  return (request) => {
    const token = enqueue(() => {
      pageSession ??= createSession(page)
      return mint(page, pageSession, request)
    })
    void enqueue(async () => {
      await pageSession?.closeAllConnections()
      await pageSession?.clearData()
    })
    return token
  }
}

/** Mints tokens for videos of the desktop site. */
export function createDesktopMinter(userAgent: string): MintToken {
  return createMinter(desktopPage(userAgent))
}

/** Mints tokens for videos of the mobile site. */
export function createPhoneMinter(chromeVersion: string): MintToken {
  return createMinter(phonePage(chromeVersion))
}
