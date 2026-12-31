/**
 * The ways of reaching YouTube. Each app tries them in an order of its own. `client` is the name
 * YouTube writes into the addresses of the videos it gives through that way. A further way is one line
 * here, one module in the ways folder, and what each app connects it with.
 */
export const WAY_LIST = [
  { name: 'desktop', label: 'Desktop site', client: 'WEB' },
  { name: 'mobile', label: 'Mobile site', client: 'MWEB' },
  { name: 'vision', label: 'YouTube app', client: 'VISIONOS' }
] as const

export type WayName = typeof WAY_LIST[number]['name']

export function wayLabel(name: WayName): string {
  return WAY_LIST.find((way) => way.name === name)?.label ?? name
}

/** The way a video stream's address was given through, or undefined for any other address. */
export function wayOfStream(url: string): WayName | undefined {
  const client = URL.canParse(url) ? new URL(url).searchParams.get('c') : null
  return WAY_LIST.find((way) => way.client === client)?.name
}

export function isWayName(value: unknown): value is WayName {
  return WAY_LIST.some((way) => way.name === value)
}
