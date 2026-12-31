import { DESKTOP_SITE } from '../pageLoader'
import { createSiteWay } from '../site'
import type { VisitorOptions } from '../visitorRule'
import type { Connection, Way } from '../way'

/** www.youtube.com, as a browser on a computer sees it. */
export function createDesktopWay(connection: Connection, numbers: VisitorOptions): Way {
  return createSiteWay({ addresses: DESKTOP_SITE, searchesAsPage: false }, connection, numbers)
}
