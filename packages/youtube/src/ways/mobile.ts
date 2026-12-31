import { toDesktopLayout, withDesktopLayout } from '../mobileLayout'
import { MOBILE_SITE, mobileContentContext, mobileContext } from '../mobileSite'
import { createSiteWay } from '../site'
import type { VisitorOptions } from '../visitorRule'
import type { Connection, Way } from '../way'

/**
 * m.youtube.com, as a phone's browser sees it, which knows the visitor by its cookies. Videos,
 * searches, channels, playlists and comments all come from the mobile site.
 */
export function createMobileWay(connection: Connection, numbers: VisitorOptions): Way {
  const { visits } = connection
  if (!visits) {
    throw new Error('The mobile site needs a phone browser')
  }
  return createSiteWay({
    addresses: MOBILE_SITE,
    searchesAsPage: true,
    layout: { data: toDesktopLayout, fetch: withDesktopLayout },
    context: (videoId) => mobileContext(videoId, visits.screen),
    contentContext: mobileContentContext
  }, connection, numbers)
}
