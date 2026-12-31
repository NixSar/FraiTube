import { describe, expect, it } from 'vitest'
import { clientNumber } from '../../packages/youtube/src/clientNumber'
import { mobileContentContext, mobileContext, MOBILE_SITE } from '../../packages/youtube/src/mobileSite'
import { createPageLoader } from '../../packages/youtube/src/pageLoader'

const screen = { width: 412, height: 923, density: 2.625 }

describe('the mobile site', () => {
  it('has plain addresses on m.youtube.com', () => {
    expect(MOBILE_SITE.watch('dQw4w9WgXcQ')).toBe('https://m.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(MOBILE_SITE.home).toBe('https://m.youtube.com/')
  })

  it('is what the page loader asks when it is given', async () => {
    const asked: string[] = []
    const loader = createPageLoader(async (url) => {
      asked.push(url)
      throw new Error('refused')
    }, MOBILE_SITE)
    await expect(loader.load('dQw4w9WgXcQ')).rejects.toThrow('refused')
    expect(asked).toEqual(['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'https://m.youtube.com/'])
  })

  it('loads a page with the fetch of its own visit', async () => {
    const visited: string[] = []
    const loader = createPageLoader(() => Promise.reject(new Error('the shared fetch was used')), MOBILE_SITE)
    await expect(loader.load('dQw4w9WgXcQ', async (url) => {
      visited.push(url)
      return 'no page'
    })).rejects.toThrow('ytcfg')
    expect(visited).toHaveLength(2)
  })

  it('names the phone screen and the open video in the client details', () => {
    expect(mobileContext('dQw4w9WgXcQ', screen)).toMatchObject({
      screenWidthPoints: 412,
      screenHeightPoints: 923,
      screenPixelDensity: 3,
      screenDensityFloat: 2.625,
      originalUrl: 'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      mainAppWebInfo: { graftUrl: '/watch?v=dQw4w9WgXcQ' }
    })
    expect(mobileContentContext('dQw4w9WgXcQ')).toMatchObject({
      currentUrl: '/watch?v=dQw4w9WgXcQ',
      referer: 'https://m.youtube.com/watch?v=dQw4w9WgXcQ'
    })
  })
})

describe('clientNumber', () => {
  it('is the number the page gives its own client', () => {
    expect(clientNumber({ INNERTUBE_CONTEXT_CLIENT_NAME: 2 })).toBe('2')
    expect(clientNumber({ INNERTUBE_CONTEXT_CLIENT_NAME: 1 })).toBe('1')
  })

  it('is the desktop site when the page gives none', () => {
    expect(clientNumber({})).toBe('1')
  })
})
