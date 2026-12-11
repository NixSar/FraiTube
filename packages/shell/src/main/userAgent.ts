/**
 * The user agent without the app's own name. The Electron part stays: YouTube compares the user agent
 * with the browser it runs in, and refuses proof of origin tokens when the two do not match.
 */
export function withoutAppName(userAgent: string): string {
  return userAgent.replace(/ (fraitube|@fraitube\/shell)\/\S+/gi, '')
}
