import { parseWatchPage, type WatchPage } from './page'

/** Loads a page and returns its HTML, throwing PageRefused when YouTube refuses it. */
export type FetchHtml = (url: string) => Promise<string>

/** YouTube answered, but not with the page. A failed connection is a different error. */
export class PageRefused extends Error {}

/** The addresses of one of YouTube's sites. */
export interface Site {
  home: string
  watch(videoId: string): string
}

export interface PageLoader {
  /**
   * The watch page of a video, or the home page once YouTube has refused a watch page. `visit` loads
   * the page in place of the loader's own function.
   */
  load(videoId: string, visit?: FetchHtml): Promise<WatchPage>
  readonly usingHomePage: boolean
}

export const HOME_PAGE_URL = 'https://www.youtube.com/'

export function watchPageUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}&bpctr=9999999999&has_verified=1`
}

/** Reads a page's data; an answer without them is a captcha or an error page. */
function readPage(html: string): WatchPage {
  try {
    return parseWatchPage(html)
  } catch (error) {
    throw new PageRefused(error instanceof Error ? error.message : String(error))
  }
}

export const DESKTOP_SITE: Site = { home: HOME_PAGE_URL, watch: watchPageUrl }

/**
 * When YouTube answers a watch page with a captcha or an error, it keeps doing so for a while.
 * From then on, until the app restarts, the home page provides ytcfg and the BotGuard challenge,
 * and the player response is requested separately. `onRefused` runs when YouTube refuses a watch
 * page, before the home page is loaded.
 */
export function createPageLoader(fetchHtml: FetchHtml, site = DESKTOP_SITE, onRefused?: () => void): PageLoader {
  let usingHomePage = false

  async function loadHomePage(visit: FetchHtml): Promise<WatchPage> {
    const page = readPage(await visit(site.home))
    return { ...page, playerResponse: undefined, initialData: undefined }
  }

  return {
    get usingHomePage() {
      return usingHomePage
    },
    async load(videoId, visit = fetchHtml) {
      if (!usingHomePage) {
        try {
          return readPage(await visit(site.watch(videoId)))
        } catch (error) {
          usingHomePage = true
          if (error instanceof PageRefused) {
            onRefused?.()
          }
        }
      }
      return loadHomePage(visit)
    }
  }
}
