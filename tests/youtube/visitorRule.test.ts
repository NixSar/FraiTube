import { describe, expect, it } from 'vitest'
import { createVisitorKeeper, type VisitorKeeper, type VisitorRule } from '../../packages/youtube/src/visitorRule'

function keeperWith(rule: () => VisitorRule): { keeper: VisitorKeeper, reasons: string[], dropped: () => number } {
  const reasons: string[] = []
  let count = 0
  return { keeper: createVisitorKeeper({ rule, onChange: (reason) => reasons.push(reason) }, () => count++), reasons, dropped: () => count }
}

describe('createVisitorKeeper', () => {
  it('keeps the number from video to video until YouTube refuses it, and says why it changes', () => {
    const { keeper, reasons, dropped } = keeperWith(() => 'keep')
    keeper.videoStarts()
    keeper.videoStarts()
    expect(dropped()).toBe(0)
    keeper.refused()
    expect(dropped()).toBe(1)
    expect(reasons).toEqual(['YouTube refused the last one'])
  })

  it('drops the number before every video after the first', () => {
    const { keeper, reasons, dropped } = keeperWith(() => 'everyVideo')
    keeper.videoStarts()
    expect(dropped()).toBe(0)
    keeper.videoStarts()
    keeper.videoStarts()
    expect(dropped()).toBe(2)
    expect(reasons).toEqual(['every video gets a new one', 'every video gets a new one'])
  })

  it('changes a refused number once, not again for the retry', () => {
    const { keeper, dropped } = keeperWith(() => 'everyVideo')
    keeper.videoStarts()
    keeper.refused()
    keeper.videoStarts()
    expect(dropped()).toBe(1)
  })

  it('follows a rule changed in between from the next video', () => {
    let rule: VisitorRule = 'keep'
    const { keeper, dropped } = keeperWith(() => rule)
    keeper.videoStarts()
    rule = 'everyVideo'
    expect(dropped()).toBe(0)
    keeper.videoStarts()
    expect(dropped()).toBe(1)
    rule = 'keep'
    keeper.videoStarts()
    expect(dropped()).toBe(1)
  })
})
