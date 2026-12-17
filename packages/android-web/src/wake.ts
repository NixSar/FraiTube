/** How long a page that was asked to play waits to be woken. */
export const WAKE_LIMIT_MS = 3_000

/**
 * Resolves once the page counts as on screen, or after WAKE_LIMIT_MS. The Android side wakes a resting
 * page as it asks it to play, and the web view pauses a video that starts before the page is awake.
 */
export function whenShown(page: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>): Promise<void> {
  if (!page.hidden) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer)
      page.removeEventListener('visibilitychange', onChange)
      resolve()
    }
    const onChange = (): void => {
      if (!page.hidden) {
        finish()
      }
    }
    const timer = setTimeout(finish, WAKE_LIMIT_MS)
    page.addEventListener('visibilitychange', onChange)
  })
}
