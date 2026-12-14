import { describe, expect, it } from 'vitest'
import { BOT_CHECK_RETRIES, isBotCheck, retriedOnBotCheck } from '../../packages/youtube/src/botCheck'

const botCheck = { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }
const ok = { status: 'OK', reason: undefined }

describe('isBotCheck', () => {
  it('knows YouTube\'s request to confirm the viewer is not a bot', () => {
    expect(isBotCheck(botCheck)).toBe(true)
  })

  it('leaves out a sign-in for another reason and a playable video', () => {
    expect(isBotCheck({ status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' })).toBe(false)
    expect(isBotCheck(ok)).toBe(false)
  })
})

describe('retriedOnBotCheck', () => {
  it('loads once when the first answer is not a bot check', async () => {
    let loads = 0
    const result = await retriedOnBotCheck(async () => {
      loads++
      return ok
    })
    expect(result).toBe(ok)
    expect(loads).toBe(1)
  })

  it('loads again after each bot check and gives the first answer that is not one', async () => {
    const answers = [botCheck, botCheck, ok]
    let loads = 0
    const result = await retriedOnBotCheck(async () => answers[loads++] ?? ok)
    expect(result).toBe(ok)
    expect(loads).toBe(3)
  })

  it('stops after three retries, even when every answer is a bot check', async () => {
    let loads = 0
    const result = await retriedOnBotCheck(async () => {
      loads++
      return botCheck
    })
    expect(result).toBe(botCheck)
    expect(BOT_CHECK_RETRIES).toBe(3)
    expect(loads).toBe(1 + BOT_CHECK_RETRIES)
  })
})
