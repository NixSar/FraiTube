import { describe, expect, it } from 'vitest'
import { createVisitor, readVisitor, visitorHeader } from '../../packages/youtube/src/visitor'

const named = (visitorData: unknown): Record<string, unknown> => ({ INNERTUBE_CONTEXT: { client: { visitorData } } })

describe('readVisitor', () => {
  it('gives the number a page names, as the page writes it', () => {
    expect(readVisitor(named('CgtBYmMtZGVm_w%3D%3D'))).toBe('CgtBYmMtZGVm_w%3D%3D')
  })

  it('gives none when the page names no visitor', () => {
    expect(readVisitor({})).toBeUndefined()
    expect(readVisitor(named(undefined))).toBeUndefined()
    expect(readVisitor(named(''))).toBeUndefined()
  })

  it('refuses text that could add to a header', () => {
    expect(readVisitor(named('Cgt\r\nCookie: a=b'))).toBeUndefined()
  })
})

describe('visitorHeader', () => {
  it('writes the end signs as YouTube expects them in a header', () => {
    expect(visitorHeader('CgtBYmMtZGVm_w%3D%3D')).toEqual({ 'x-goog-visitor-id': 'CgtBYmMtZGVm_w==' })
  })

  it('sends nothing without a number', () => {
    expect(visitorHeader(undefined)).toEqual({})
  })
})

describe('createVisitor', () => {
  it('takes its number from the first page only once', async () => {
    let opened = 0
    const visitor = createVisitor(async () => {
      opened++
      return named('first')
    })
    await Promise.all([visitor.open(), visitor.open()])
    await visitor.open()
    expect(opened).toBe(1)
    expect(visitor.number).toBe('first')
  })

  it('goes on without a number when the first page fails, and asks again the next time', async () => {
    const answers = [() => Promise.reject(new Error('offline')), () => Promise.resolve(named('second'))]
    const visitor = createVisitor(() => answers.shift()!())
    await visitor.open()
    expect(visitor.number).toBeUndefined()
    await visitor.open()
    expect(visitor.number).toBe('second')
  })

  it('keeps its number when a page names none', () => {
    const visitor = createVisitor(async () => ({}))
    visitor.meet(named('first'))
    visitor.meet({})
    expect(visitor.number).toBe('first')
  })

  it('takes a new number from the next page after a refusal, without opening the first page again', async () => {
    let opened = 0
    const visitor = createVisitor(async () => {
      opened++
      return named('first')
    })
    await visitor.open()
    visitor.forget()
    await visitor.open()
    expect(visitor.number).toBeUndefined()
    visitor.meet(named('second'))
    expect(visitor.number).toBe('second')
    expect(opened).toBe(1)
  })
})
