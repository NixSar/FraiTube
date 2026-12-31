import type { Site } from './pageLoader'

/** The mobile site's address, which phones' browsers play videos on. */
export const MOBILE_ORIGIN = 'https://m.youtube.com'

export const MOBILE_SITE: Site = {
  home: `${MOBILE_ORIGIN}/`,
  watch: (videoId) => MOBILE_ORIGIN + watchPath(videoId)
}

/** A phone's screen, its width and height in CSS pixels. */
export interface PhoneScreen {
  width: number
  height: number
  density: number
}

function watchPath(videoId: string): string {
  return `/watch?v=${videoId}`
}

/** What the mobile site's own requests say about the screen and the open page, a video's or the home page, beside what the page gives. */
export function mobileContext(videoId: string | undefined, screen: PhoneScreen): Record<string, unknown> {
  const path = videoId === undefined ? '/' : watchPath(videoId)
  return {
    screenWidthPoints: screen.width,
    screenHeightPoints: screen.height,
    screenPixelDensity: Math.round(screen.density),
    screenDensityFloat: screen.density,
    connectionType: 'CONN_WIFI',
    originalUrl: MOBILE_ORIGIN + path,
    mainAppWebInfo: { graftUrl: path, webDisplayMode: 'WEB_DISPLAY_MODE_BROWSER', isWebNativeShareAvailable: true }
  }
}

/** What the mobile site's /player request says about the open video. */
export function mobileContentContext(videoId: string): Record<string, unknown> {
  return {
    currentUrl: watchPath(videoId),
    referer: MOBILE_SITE.watch(videoId),
    autonavState: 'STATE_NONE',
    autoCaptionsDefaultOn: false,
    html5Preference: 'HTML5_PREF_WANTS'
  }
}
