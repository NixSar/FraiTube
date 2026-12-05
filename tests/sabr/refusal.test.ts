import { describe, expect, it } from 'vitest'
import { createRefusalCounter, REFUSAL_LIMIT } from '../../packages/sabr/src/refusal'

describe('createRefusalCounter', () => {
  it('counts a stream as refused after two 403 answers in a row', () => {
    const counter = createRefusalCounter()
    expect(REFUSAL_LIMIT).toBe(2)
    expect(counter.onAnswer(403)).toBe(false)
    expect(counter.onAnswer(403)).toBe(true)
  })

  it('starts counting again after any other answer', () => {
    const counter = createRefusalCounter()
    counter.onAnswer(403)
    expect(counter.onAnswer(200)).toBe(false)
    expect(counter.onAnswer(403)).toBe(false)
    expect(counter.onAnswer(500)).toBe(false)
    expect(counter.onAnswer(403)).toBe(false)
  })
})
