import { describe, expect, it } from 'vitest'
import { createFailover } from '../../packages/youtube/src/failover'
import type { WayName } from '../../packages/youtube/src/wayList'

const VIDEO = 'dQw4w9WgXcQ'

/** The ways a video goes through while every one refuses it. */
function waysUntilGivenUp(failover: ReturnType<typeof createFailover>): WayName[] {
  const tried: WayName[] = []
  for (let way = failover.wayFor(VIDEO); way && tried.length < 20; way = failover.wayFor(VIDEO)) {
    tried.push(way)
    failover.refused(VIDEO, way)
  }
  return tried
}

describe('createFailover', () => {
  it('tries every way twice, the chosen one first', () => {
    expect(waysUntilGivenUp(createFailover(() => 'mobile', ['desktop', 'mobile']))).toEqual(['mobile', 'mobile', 'desktop', 'desktop'])
  })

  it('goes through the ways in the order of the app, each as often as it says', () => {
    expect(waysUntilGivenUp(createFailover(() => 'desktop', ['desktop', 'vision', 'mobile'], { desktop: 4 })))
      .toEqual(['desktop', 'desktop', 'desktop', 'desktop', 'vision', 'vision', 'mobile', 'mobile'])
    expect(waysUntilGivenUp(createFailover(() => 'vision', ['vision', 'mobile', 'desktop'])))
      .toEqual(['vision', 'vision', 'mobile', 'mobile', 'desktop', 'desktop'])
  })

  it('starts over with a video that is opened anew', () => {
    const failover = createFailover(() => 'mobile', ['desktop', 'mobile'])
    waysUntilGivenUp(failover)
    expect(failover.wayFor(VIDEO)).toBeUndefined()
    failover.startOver(VIDEO)
    expect(failover.wayFor(VIDEO)).toBe('mobile')
  })

  it('counts the refusals of each video on its own', () => {
    const failover = createFailover(() => 'desktop', ['desktop', 'mobile'])
    waysUntilGivenUp(failover)
    expect(failover.wayFor('SiryvrStb8E')).toBe('desktop')
  })

  it('starts the next videos with the way that worked last', () => {
    const failover = createFailover(() => 'mobile', ['desktop', 'mobile'])
    failover.worked('desktop')
    expect(failover.current()).toBe('desktop')
    expect(waysUntilGivenUp(failover)).toEqual(['desktop', 'desktop', 'mobile', 'mobile'])
  })

  it('goes back to the chosen way once the choice changes', () => {
    let chosen: WayName = 'mobile'
    const failover = createFailover(() => chosen, ['desktop', 'mobile'])
    failover.worked('desktop')
    chosen = 'desktop'
    expect(failover.current()).toBe('desktop')
    chosen = 'mobile'
    expect(failover.current()).toBe('mobile')
  })

  it('takes the first way the app has when the chosen one is missing', () => {
    expect(createFailover(() => 'mobile', ['desktop']).current()).toBe('desktop')
  })
})
