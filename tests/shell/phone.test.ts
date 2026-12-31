import { describe, expect, it, vi } from 'vitest'
import { chromeBrands, handedHeaders, phoneUserAgent, withHandedCookies } from '../../packages/shell/src/main/phone'

vi.mock('electron', () => ({ session: {} }))

describe('the phone the desktop app visits the mobile site as', () => {
  it('names Chrome of the version inside the app', () => {
    expect(phoneUserAgent('144.0.7559.31')).toContain('Android 10; K')
    expect(phoneUserAgent('144.0.7559.31')).toContain('Chrome/144.0.0.0 Mobile')
    expect(chromeBrands('144.0.7559.31')).toContainEqual({ brand: 'Google Chrome', version: '144' })
  })

  it('sends the headers handed over with a request, and only those', () => {
    const handed = { accept: 'text/html', 'sec-ch-ua-mobile': '?1' }
    expect(handedHeaders({ 'x-fraitube-headers': JSON.stringify(handed), Accept: '*/*' }, 'Phone')).toEqual({ ...handed, 'User-Agent': 'Phone' })
    expect(handedHeaders({ Accept: '*/*' }, 'Phone')).toEqual({ Accept: '*/*' })
  })

  it('hands the cookies of an answer over, so the session keeps none', () => {
    expect(withHandedCookies({ 'Set-Cookie': ['a=1; Path=/', 'b=2'], Date: ['today'] })).toEqual({
      Date: ['today'],
      'x-fraitube-cookie': [`${encodeURIComponent('a=1; Path=/')}, ${encodeURIComponent('b=2')}`]
    })
    expect(withHandedCookies({ Date: ['today'] })).toEqual({ Date: ['today'] })
  })
})
