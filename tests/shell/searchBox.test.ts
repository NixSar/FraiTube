import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSuggester, SUGGEST_DELAY_MS } from '../../packages/shell/src/renderer/searchSuggestions'
import { searchEntries, searchEntryKey, stepPick, type SearchEntry } from '../../packages/shell/src/shared/searchHistory'

const entries: SearchEntry[] = searchEntries(
  [{ query: 'tea tairovic', searchedAt: 2 }],
  ['tea tairovic hajde', 'tea tairovic bonita']
)
const keys = entries.map(searchEntryKey)

describe('stepPick', () => {
  it('puts the picked entry into the box, one step down or up at a time', () => {
    const first = stepPick(entries, undefined, 1, 'tea')
    expect(first).toEqual({ picked: keys[0], text: 'tea tairovic' })
    const second = stepPick(entries, first.picked, 1, 'tea')
    expect(second).toEqual({ picked: keys[1], text: 'tea tairovic hajde' })
    expect(stepPick(entries, second.picked, -1, 'tea')).toEqual(first)
  })

  it('brings the typed text back past the last entry and above the first', () => {
    expect(stepPick(entries, keys[2], 1, 'tea')).toEqual({ picked: undefined, text: 'tea' })
    expect(stepPick(entries, keys[0], -1, 'tea')).toEqual({ picked: undefined, text: 'tea' })
  })

  it('enters the list at its other end from the typed text', () => {
    expect(stepPick(entries, undefined, -1, 'tea')).toEqual({ picked: keys[2], text: 'tea tairovic bonita' })
  })

  it('keeps the typed text when the list is empty', () => {
    expect(stepPick([], undefined, 1, 'tea')).toEqual({ picked: undefined, text: 'tea' })
  })
})

describe('the search box with the suggester', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('asks for suggestions for typed text only, not for an entry picked with the arrow keys', async () => {
    const asked: string[] = []
    const suggester = createSuggester(async (text) => {
      asked.push(text)
      return [`${text} hajde`, `${text} bonita`]
    }, () => undefined)

    // As the search box does it: typing moves the typed text, and the list is asked for it.
    let typed = 'tea'
    suggester.type(typed)
    await vi.advanceTimersByTimeAsync(SUGGEST_DELAY_MS)
    expect(asked).toEqual(['tea'])

    // The arrow keys change the box's text and leave the typed text, so nothing is asked.
    const shown = searchEntries([], ['tea hajde', 'tea bonita'])
    let box = stepPick(shown, undefined, 1, typed)
    box = stepPick(shown, box.picked, 1, typed)
    expect(box.text).toBe('tea bonita')
    await vi.advanceTimersByTimeAsync(SUGGEST_DELAY_MS * 4)
    expect(asked).toEqual(['tea'])

    // Adding to the picked text is typing again, and the list is asked for the new text.
    typed = `${box.text} m`
    suggester.type(typed)
    await vi.advanceTimersByTimeAsync(SUGGEST_DELAY_MS)
    expect(asked).toEqual(['tea', 'tea bonita m'])
  })
})
