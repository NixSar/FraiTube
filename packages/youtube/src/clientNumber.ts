/** The number YouTube gives the client of a page, from its ytcfg: 1 is the desktop site, 2 the mobile site. */
export function clientNumber(ytConfig: unknown): string {
  const number = (ytConfig as Record<string, unknown> | undefined)?.['INNERTUBE_CONTEXT_CLIENT_NAME']
  return typeof number === 'number' ? String(number) : '1'
}
