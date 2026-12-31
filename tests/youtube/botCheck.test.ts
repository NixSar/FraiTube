import { describe, expect, it } from 'vitest'
import { isBotCheck } from '../../packages/youtube/src/botCheck'

describe('isBotCheck', () => {
  it('knows YouTube\'s request to confirm the viewer is not a bot', () => {
    expect(isBotCheck({ status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' })).toBe(true)
  })

  it('leaves out a sign-in for another reason and a playable video', () => {
    expect(isBotCheck({ status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' })).toBe(false)
    expect(isBotCheck({ status: 'OK' })).toBe(false)
  })
})
