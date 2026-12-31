import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createYoutube, type VisitorRule } from '../../packages/youtube/src/index'
import { VISION_USER_AGENT } from '../../packages/youtube/src/visionPro'

const VIDEO = 'dQw4w9WgXcQ'
const FILE = 'https://rr1.googlevideo.com/videoplayback?c=VISIONOS'

interface Asked {
  path: string
  visitor: string | null
  body: { videoId?: string; context?: { client?: Record<string, unknown> } }
}

interface Behavior {
  /** The status of a request for a part of a video's file, for the visitor in use. */
  files?: (visitor: number) => number
  player?: Record<string, unknown>
}

/** YouTube as the Vision Pro way meets it. Every new visitor gets the next number. */
function fakeYoutube({ files = () => 200, player = {} }: Behavior = {}): { asked: Asked[]; fetch: typeof fetch } {
  const asked: Asked[] = []
  let visitors = 0
  return {
    asked,
    async fetch(input, init) {
      const request = input instanceof Request ? input : new Request(input instanceof URL ? input.href : input, init)
      const url = new URL(request.url)
      const text = await request.text()
      const path = url.host === 'www.youtube.com' ? url.pathname.replace('/youtubei/v1/', '') : `file ${url.searchParams.get('range')}`
      asked.push({ path, visitor: request.headers.get('x-goog-visitor-id'), body: text.startsWith('{') ? JSON.parse(text) as Asked['body'] : {} })
      if (path === 'visitor_id') {
        visitors++
        return Response.json({ responseContext: { visitorData: `visitor${visitors}` } })
      }
      if (path === 'player') {
        return Response.json({
          playabilityStatus: { status: 'OK' },
          videoDetails: { title: 'A song', author: 'A singer', channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw', lengthSeconds: '212' },
          streamingData: {
            adaptiveFormats: [
              { itag: 243, url: `${FILE}&itag=243`, contentLength: '9000', initRange: { start: '0', end: '9' }, indexRange: { start: '10', end: '99' } },
              { itag: 278, url: `${FILE}&itag=278`, contentLength: '1000', initRange: { start: '0', end: '9' }, indexRange: { start: '10', end: '99' } },
              { itag: 999, url: `${FILE}&itag=999` }
            ]
          },
          captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: `https://www.youtube.com/api/timedtext?v=${VIDEO}`, languageCode: 'en', vssId: '.en' }] } },
          ...player
        })
      }
      if (url.pathname === '/api/timedtext') {
        return Response.json({ events: [{ tStartMs: 1000, dDurationMs: 500, segs: [{ utf8: 'Hello' }] }] })
      }
      return url.host === 'www.youtube.com' ? Response.json({}) : new Response('x', { status: files(visitors) })
    }
  }
}

function client(fetcher: typeof fetch, rule: VisitorRule = 'keep', log?: (message: string) => void): ReturnType<typeof createYoutube> {
  return createYoutube({ way: () => 'vision', visitorRule: () => rule, connections: { vision: { userAgent: VISION_USER_AGENT, fetch: fetcher } }, log })
}

const asks = (asked: Asked[], path: string): Asked[] => asked.filter((request) => request.path === path)

describe('videos as an Apple Vision Pro gets them', () => {
  it('come as plain files, without a page or a token', async () => {
    const youtube = fakeYoutube()
    const playback = await client(youtube.fetch).getPlayback(VIDEO)
    expect(playback).toMatchObject({ status: 'OK', title: 'A song', durationSeconds: 212 })
    expect(playback.sabr).toBeUndefined()
    // A format that names no list of its pieces cannot be read.
    expect(playback.files?.formats.map((format) => format['itag'])).toEqual([243, 278])
    expect(youtube.asked.some((request) => request.path.includes('watch'))).toBe(false)
    const [player] = asks(youtube.asked, 'player')
    expect(player?.visitor).toBe('visitor1')
    expect(player?.body.context?.client).toMatchObject({ clientName: 'VISIONOS', visitorData: 'visitor1' })
  })

  it('come as one visitor, whose files are checked once', async () => {
    const youtube = fakeYoutube()
    const ways = client(youtube.fetch)
    await ways.getPlayback(VIDEO)
    await ways.getPlayback('SiryvrStb8E')
    expect(asks(youtube.asked, 'visitor_id')).toHaveLength(1)
    expect(asks(youtube.asked, 'player').map((request) => request.visitor)).toEqual(['visitor1', 'visitor1'])
    expect(asks(youtube.asked, 'file 500-500')).toHaveLength(1)
  })

  it('come as a new visitor each when that is chosen', async () => {
    const youtube = fakeYoutube()
    const ways = client(youtube.fetch, 'everyVideo')
    await ways.getPlayback(VIDEO)
    await ways.getPlayback('SiryvrStb8E')
    expect(asks(youtube.asked, 'player').map((request) => request.visitor)).toEqual(['visitor1', 'visitor2'])
  })

  it('are asked for as a new visitor when the files are refused', async () => {
    const told: string[] = []
    const youtube = fakeYoutube({ files: (visitor) => visitor === 1 ? 403 : 200 })
    const playback = await client(youtube.fetch, 'keep', (message) => told.push(message)).getPlayback(VIDEO)
    expect(playback.files).toBeDefined()
    expect(asks(youtube.asked, 'player').map((request) => request.visitor)).toEqual(['visitor1', 'visitor2'])
    expect(told[0]).toBe('YouTube app: YouTube refused dQw4w9WgXcQ (its video files)')
  })

  it('are refused by the bot message', async () => {
    const reason = 'Sign in to confirm you’re not a bot'
    const youtube = fakeYoutube({ player: { playabilityStatus: { status: 'LOGIN_REQUIRED', reason }, streamingData: undefined } })
    await expect(client(youtube.fetch).getPlayback(VIDEO)).resolves.toMatchObject({ status: 'LOGIN_REQUIRED', reason })
    expect(asks(youtube.asked, 'player')).toHaveLength(2)
  })

  it('bring their subtitles without a token', async () => {
    const ways = client(fakeYoutube().fetch)
    const { captions } = await ways.getPlayback(VIDEO)
    expect(captions.map((track) => track.id)).toEqual(['.en'])
    await expect(ways.getCaptions(VIDEO, '.en')).resolves.toEqual([{ start: 1, end: 1.5, text: 'Hello' }])
  })

  it('leave under the same browser name on Android', () => {
    const kotlin = readFileSync(join(import.meta.dirname, '../../android/app/src/main/kotlin/io/github/nixsar/fraitube/NativeRequests.kt'), 'utf8')
    expect(kotlin).toContain(`"${VISION_USER_AGENT}"`)
  })
})
