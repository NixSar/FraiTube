import type { YtConfig } from './page'

/** The visitor number a page names, or undefined when it names none. */
export function readVisitor(ytConfig: YtConfig): string | undefined {
  const context = ytConfig['INNERTUBE_CONTEXT'] as { client?: { visitorData?: unknown } } | undefined
  const visitorData = context?.client?.visitorData
  return typeof visitorData === 'string' && /^[A-Za-z0-9_=%-]+$/.test(visitorData) ? visitorData : undefined
}

/** The header that asks for a page as this visitor. */
export function visitorHeader(number: string | undefined): Record<string, string> {
  return number ? { 'x-goog-visitor-id': number.replace(/%3D/gi, '=') } : {}
}

/** The one visitor YouTube sees. Its number is kept in memory only, until YouTube refuses it. */
export interface Visitor {
  /** Undefined before the first page, and after a refusal until the next page. */
  readonly number: string | undefined
  /** Gets a number when none was asked for yet. Without one the next page gives it. */
  open(): Promise<void>
  /** Takes over the number a page names. */
  meet(ytConfig: YtConfig): void
  /** Drops the number, so the next page comes as a new visitor. */
  forget(): void
}

/**
 * `firstPage` loads the settings of the page the first number comes from. With `opensAnew` a dropped number
 * is replaced by asking it again; without it the next page names the new one.
 */
export function createVisitor(firstPage: () => Promise<YtConfig>, opensAnew = false): Visitor {
  let number: string | undefined
  let opening: Promise<void> | undefined

  function meet(ytConfig: YtConfig): void {
    number = readVisitor(ytConfig) ?? number
  }

  return {
    get number() {
      return number
    },
    open() {
      opening ??= firstPage().then(meet, () => {
        opening = undefined
      })
      return opening
    },
    meet,
    forget() {
      number = undefined
      if (opensAnew) {
        opening = undefined
      }
    }
  }
}
