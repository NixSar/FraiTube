import type { VisitorOptions } from '../visitorRule'
import type { Connection, Way } from '../way'
import type { WayName } from '../wayList'
import { createDesktopWay } from './desktop'
import { createMobileWay } from './mobile'
import { createVisionWay } from './vision'

export type CreateWay = (connection: Connection, numbers: VisitorOptions) => Way

/** The module of every way in the list. */
export const WAYS: Record<WayName, CreateWay> = {
  desktop: createDesktopWay,
  mobile: createMobileWay,
  vision: createVisionWay
}
