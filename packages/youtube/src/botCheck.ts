/** YouTube's playability answer: its status, and the reason it gives when the video does not play. */
export interface Playability {
  status: string
  reason?: string
}

/** True when YouTube asks the viewer to sign in to confirm they are not a bot. */
export function isBotCheck(answer: Playability): boolean {
  return answer.status === 'LOGIN_REQUIRED' && /not a bot/i.test(answer.reason ?? '')
}
