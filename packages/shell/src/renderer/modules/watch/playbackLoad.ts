/** The waits before the second and the third try to load a video's data. */
export const LOAD_RETRY_WAITS_MS: readonly number[] = [1000, 2000]

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Loads a video's data, and tries again after each wait when the request fails, as it does when the
 * connection drops. Fails with the last error once every try has failed, or as soon as `wanted` says
 * that nobody waits for the data any more.
 */
export async function loadWithRetries<T>(load: () => Promise<T>, wanted: () => boolean, wait: (ms: number) => Promise<void> = delay): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await load()
    } catch (cause) {
      const pause = LOAD_RETRY_WAITS_MS[attempt]
      if (pause === undefined || !wanted()) {
        throw cause
      }
      await wait(pause)
      if (!wanted()) {
        throw cause
      }
    }
  }
}
