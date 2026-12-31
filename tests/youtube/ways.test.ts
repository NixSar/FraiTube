import { describe, expect, it } from 'vitest'
import { createYoutube, type Connection, type VisitorRule, type WayName } from '../../packages/youtube/src/index'

const VIDEO = 'dQw4w9WgXcQ'

/** A connection that writes down which addresses are asked for, and answers every request the same. */
function connection(asked: string[], answer: () => Promise<Response>, forgotten?: () => void): Connection {
  const ask: typeof fetch = (input) => {
    asked.push(input instanceof Request ? input.url : String(input))
    return answer()
  }
  return {
    userAgent: 'test',
    fetch: ask,
    mintPoToken: () => Promise.reject(new Error('no token')),
    visits: { openVisit: () => ask, forgetVisitor: () => forgotten?.(), screen: { width: 412, height: 915, density: 2 } }
  }
}

const offline = (): Promise<Response> => Promise.reject(new Error('offline'))
const refused = (): Promise<Response> => Promise.resolve(new Response('', { status: 429 }))

const watchPages = (asked: string[]): string[] => asked.filter((url) => url.includes('/watch?')).map((url) => new URL(url).host)
/** The sites asked for their page, in order, each run of requests once. */
const sites = (asked: string[]): string[] => asked
  .filter((url) => ['/watch', '/'].includes(new URL(url).pathname))
  .map((url) => new URL(url).host)
  .filter((host, index, all) => host !== all[index - 1])

describe('the ways of reaching YouTube', () => {
  it('takes the chosen way at every video', async () => {
    const asked: string[] = []
    let way: WayName = 'desktop'
    const youtube = createYoutube({ way: () => way, connections: { desktop: connection(asked, offline), mobile: connection(asked, offline) } })
    await expect(youtube.getPlayback(VIDEO)).rejects.toThrow('offline')
    expect(watchPages(asked)).toEqual(['www.youtube.com'])
    way = 'mobile'
    await expect(youtube.getPlayback(VIDEO)).rejects.toThrow('offline')
    expect(watchPages(asked)).toEqual(['www.youtube.com', 'm.youtube.com'])
  })

  it('moves on to the next way when YouTube refuses the pages, with a new visitor each time', async () => {
    const asked: string[] = []
    const told: string[] = []
    let forgotten = 0
    const youtube = createYoutube({
      way: () => 'mobile',
      connections: { desktop: connection(asked, refused), mobile: connection(asked, refused, () => forgotten++) },
      log: (message) => told.push(message)
    })
    await expect(youtube.getPlayback(VIDEO)).rejects.toThrow('in every way')
    expect(sites(asked.filter((url) => !url.includes('youtubei')))).toEqual(['m.youtube.com', 'www.youtube.com'])
    expect(told.filter((message) => message.includes('YouTube refused dQw4w9WgXcQ (')).map((message) => message.split(':')[0]))
      .toEqual(['Mobile site', 'Mobile site', 'Desktop site', 'Desktop site'])
    expect(forgotten).toBeGreaterThanOrEqual(2)
  })

  it('goes through the ways in the order and as often as the app says', async () => {
    const told: string[] = []
    const youtube = createYoutube({
      way: () => 'desktop',
      order: ['desktop', 'vision', 'mobile'],
      tries: { desktop: 4 },
      visitorRule: (way) => way === 'desktop' ? 'everyVideo' : 'keep',
      connections: { desktop: connection([], refused), mobile: connection([], refused), vision: connection([], refused) },
      log: (message) => told.push(message)
    })
    await expect(youtube.getPlayback(VIDEO)).rejects.toThrow('in every way')
    expect(told.filter((message) => message.includes('YouTube refused dQw4w9WgXcQ (')).map((message) => message.split(':')[0]))
      .toEqual([...Array<string>(4).fill('Desktop site'), 'YouTube app', 'YouTube app', 'Mobile site', 'Mobile site'])
  })

  it('asks for watch pages without a number while every video gets a new one, and with the kept one otherwise', async () => {
    const watched = async (rule: VisitorRule): Promise<{ paths: string[], numbers: (string | null)[] }> => {
      const paths: string[] = []
      const numbers: (string | null)[] = []
      const answer: typeof fetch = (input, init) => {
        const { pathname } = new URL(input instanceof Request ? input.url : String(input))
        paths.push(pathname)
        if (pathname === '/watch') {
          numbers.push(new Headers(init?.headers).get('x-goog-visitor-id'))
        }
        const config = { INNERTUBE_CONTEXT: { client: { clientName: 'WEB', clientVersion: '2.0', visitorData: `number${paths.length}` } } }
        return Promise.resolve(new Response(`ytcfg.set(${JSON.stringify(config)}); window.ytAtN({ challenge: 'none' })`))
      }
      const youtube = createYoutube({ way: () => 'desktop', visitorRule: () => rule, connections: { desktop: { userAgent: 'test', fetch: answer } } })
      // The videos fail for want of a player script, after their pages were asked for.
      await expect(youtube.getPlayback(VIDEO)).rejects.toThrow()
      await expect(youtube.getPlayback('SiryvrStb8E')).rejects.toThrow()
      return { paths, numbers }
    }
    const fresh = await watched('everyVideo')
    expect(fresh.paths[0]).toBe('/watch')
    expect(fresh.numbers).toEqual([null, null])
    const kept = await watched('keep')
    expect(kept.paths[0]).toBe('/')
    expect(kept.numbers).toHaveLength(2)
    expect(kept.numbers[0]).toBe('number1')
    expect(kept.numbers).not.toContain(null)
  })

  it('stays with its way when there is no connection', async () => {
    const asked: string[] = []
    const youtube = createYoutube({ way: () => 'mobile', connections: { desktop: connection(asked, offline), mobile: connection(asked, offline) } })
    await expect(youtube.getPlayback(VIDEO)).rejects.toThrow('offline')
    expect(watchPages(asked)).toEqual(['m.youtube.com'])
  })

  it('asks for a stream as the visitor its address was given to', async () => {
    const desktop: string[] = []
    const mobile: string[] = []
    const ok = (): Promise<Response> => Promise.resolve(new Response(''))
    const youtube = createYoutube({ way: () => 'desktop', connections: { desktop: connection(desktop, ok), mobile: connection(mobile, ok) } })
    await youtube.fetchStream('https://rr1.googlevideo.com/videoplayback?c=WEB')
    await youtube.fetchStream('https://rr2.googlevideo.com/videoplayback?c=MWEB')
    await youtube.fetchStream('https://rr3.googlevideo.com/videoplayback')
    expect(desktop.map((url) => new URL(url).host)).toEqual(['rr1.googlevideo.com', 'rr3.googlevideo.com'])
    expect(mobile.map((url) => new URL(url).host)).toEqual(['rr2.googlevideo.com'])
  })

  it('knows no video before it is loaded', async () => {
    const youtube = createYoutube({ way: () => 'desktop', connections: { desktop: connection([], offline) } })
    await expect(youtube.refreshPoToken(VIDEO)).rejects.toThrow('not loaded')
    await expect(youtube.reloadStreaming(VIDEO)).rejects.toThrow('not loaded')
    await expect(youtube.getCaptions(VIDEO, 'en')).rejects.toThrow('not available')
    await expect(youtube.getComments({ videoId: VIDEO, sort: 'top' })).rejects.toThrow('not loaded')
  })
})
