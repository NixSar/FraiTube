import { describe, expect, it } from 'vitest'
import { createVisit, newCookies, phoneBrands, phoneHeaders, phoneUrl } from '../../packages/youtube/src/phoneBrowser'
import type { SendRequest } from '../../packages/youtube/src/request'

const brands = [{ brand: 'Not:A-Brand', version: '99' }, { brand: 'Google Chrome', version: '145' }, { brand: 'Chromium', version: '145' }]
const WATCH = 'https://m.youtube.com/watch?v=dQw4w9WgXcQ'
const PLAYER = 'https://m.youtube.com/youtubei/v1/player?prettyPrint=false&alt=json'

describe('phoneBrands', () => {
  it('names Chrome where the web view names itself', () => {
    const own = [{ brand: 'Not:A-Brand', version: '99' }, { brand: 'Android WebView', version: '145' }, { brand: 'Chromium', version: '145' }]
    expect(phoneBrands(own)).toEqual(brands)
  })
})

describe('phoneUrl', () => {
  it('moves youtube.com addresses to the mobile site and leaves others', () => {
    expect(phoneUrl('https://www.youtube.com/youtubei/v1/player')).toBe('https://m.youtube.com/youtubei/v1/player')
    expect(phoneUrl('https://rr1---sn-a.googlevideo.com/videoplayback?a=1')).toBe('https://rr1---sn-a.googlevideo.com/videoplayback?a=1')
    expect(phoneUrl('https://www.google.com/js/th/a.js')).toBe('https://www.google.com/js/th/a.js')
  })
})

describe('phoneHeaders', () => {
  it('opens a page as an address typed into the browser', () => {
    const headers = phoneHeaders(WATCH, { origin: 'x', referer: 'y' }, brands, 'SOCS=CAI')
    expect(headers).toMatchObject({
      'sec-ch-ua': '"Not:A-Brand";v="99", "Google Chrome";v="145", "Chromium";v="145"',
      'sec-ch-ua-mobile': '?1',
      'sec-ch-ua-platform': '"Android"',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'none',
      'accept-language': 'en-US,en;q=0.9',
      cookie: 'SOCS=CAI'
    })
    expect(headers).not.toHaveProperty('origin')
    expect(headers).not.toHaveProperty('referer')
  })

  it('sends a player request from the mobile site itself', () => {
    const given = { 'content-type': 'application/json', 'x-youtube-client-name': '2', 'x-goog-visitor-id': 'v', 'accept-language': '*' }
    expect(phoneHeaders(PLAYER, given, brands, 'SOCS=CAI')).toMatchObject({
      'content-type': 'application/json',
      'x-youtube-client-name': '2',
      'x-goog-visitor-id': 'v',
      'accept-language': 'en-US,en;q=0.9',
      origin: 'https://m.youtube.com',
      'sec-fetch-site': 'same-origin',
      cookie: 'SOCS=CAI'
    })
  })

  it('sends no cookies and no YouTube headers to the video servers', () => {
    const given = { 'x-goog-visitor-id': 'v', 'content-type': 'application/x-protobuf' }
    const headers = phoneHeaders('https://rr1---sn-a.googlevideo.com/videoplayback', given, brands, 'SOCS=CAI')
    expect(headers).toMatchObject({
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'cors',
      origin: 'https://m.youtube.com',
      'content-type': 'application/x-protobuf'
    })
    expect(headers).not.toHaveProperty('cookie')
    expect(headers).not.toHaveProperty('x-goog-visitor-id')
  })

  it('loads the token script as a page loads a script', () => {
    const headers = phoneHeaders('https://www.google.com/js/th/a.js', {}, brands, '')
    expect(headers).toMatchObject({ 'sec-fetch-dest': 'script', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'cross-site' })
    expect(headers).not.toHaveProperty('origin')
    expect(headers).not.toHaveProperty('cookie')
  })
})

describe('createVisit', () => {
  function recorder(cookies: string[]): { send: SendRequest; sent: { url: string; headers: Record<string, string> }[] } {
    const sent: { url: string; headers: Record<string, string> }[] = []
    return {
      sent,
      send: async (url, _init, prepare) => {
        sent.push({ url, headers: prepare(url, {}) })
        return new Response('ok', { headers: cookies.map((value): [string, string] => ['x-fraitube-cookie', encodeURIComponent(value)]) })
      }
    }
  }

  it('keeps the cookies of its page for its own later requests', async () => {
    const { send, sent } = recorder(['YSC=one; Path=/; Secure', 'GPS=1; Expires=Wed, 01 Jan 2150 00:00:00 GMT'])
    const visit = createVisit(send, brands, newCookies('Europe/Zagreb'))
    await visit('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    await visit('https://www.youtube.com/youtubei/v1/player')
    expect(sent[0]).toMatchObject({ url: WATCH, headers: { cookie: 'SOCS=CAI; PREF=tz=Europe.Zagreb' } })
    expect(sent[1]?.headers['cookie']).toBe('SOCS=CAI; PREF=tz=Europe.Zagreb; YSC=one; GPS=1')
  })

  it('shares its cookies with the next visit of the same visitor, and not with a new visitor', async () => {
    const { send, sent } = recorder(['YSC=one; Path=/'])
    const cookies = newCookies('Europe/Zagreb')
    await createVisit(send, brands, cookies)(WATCH)
    await createVisit(send, brands, cookies)(WATCH)
    await createVisit(send, brands, newCookies('Europe/Zagreb'))(WATCH)
    expect(sent[1]?.headers['cookie']).toBe('SOCS=CAI; PREF=tz=Europe.Zagreb; YSC=one')
    expect(sent[2]?.headers['cookie']).toBe('SOCS=CAI; PREF=tz=Europe.Zagreb')
  })

  it('drops a cookie YouTube takes back', async () => {
    const { send, sent } = recorder(['PREF=; Expires=Thu, 01 Jan 1970 00:00:00 GMT'])
    const visit = createVisit(send, brands, newCookies('Europe/Zagreb'))
    await visit(WATCH)
    await visit(WATCH)
    expect(sent[1]?.headers['cookie']).toBe('SOCS=CAI')
  })
})
