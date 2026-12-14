/** YouTube's playability answer: its status, and the reason it gives when the video does not play. */
export interface Playability {
  status: string
  reason?: string
}

/** How many more times a video is loaded after YouTube's bot check. */
export const BOT_CHECK_RETRIES = 3

/** True when YouTube asks the viewer to sign in to confirm they are not a bot. */
export function isBotCheck(answer: Playability): boolean {
  return answer.status === 'LOGIN_REQUIRED' && /not a bot/i.test(answer.reason ?? '')
}

/**
 * Loads again while the answer is YouTube's bot check, up to BOT_CHECK_RETRIES times. YouTube asks
 * for it on single requests and lets a fresh request for the same video through.
 */
export async function retriedOnBotCheck<T extends Playability>(load: () => Promise<T>): Promise<T> {
  let answer = await load()
  for (let retry = 0; retry < BOT_CHECK_RETRIES && isBotCheck(answer); retry++) {
    answer = await load()
  }
  return answer
}
