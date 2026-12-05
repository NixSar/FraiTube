import { describe, expect, it } from 'vitest'
import { createPlaylistReader } from '../../packages/youtube/src/playlist'
import { PLAYLIST_EXPIRED_MESSAGE } from '../../packages/youtube/src/types'
import { parseRawItems } from '../../packages/youtube/src/search'

type GetInnertube = Parameters<typeof createPlaylistReader>[0]

const playlistId = 'PLabcdefghijklmnopqrstuvwxyz012345'
const channelId = 'UCabcdefghijklmnopqrstuv'

function videoRow(videoId: string, options: { playable?: boolean; info?: boolean } = {}): Record<string, unknown> {
  return {
    playlistVideoRenderer: {
      videoId,
      title: { runs: [{ text: `Video ${videoId}` }], accessibility: { accessibilityData: { label: `Video ${videoId}` } } },
      index: { simpleText: '1' },
      shortBylineText: { runs: [{ text: 'A channel', navigationEndpoint: { browseEndpoint: { browseId: channelId } } }] },
      thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, width: 480, height: 360 }] },
      lengthText: { simpleText: '12:34' },
      lengthSeconds: '754',
      isPlayable: options.playable ?? true,
      ...(options.info === false ? {} : { videoInfo: { runs: [{ text: '1.2M views' }, { text: ` ${String.fromCodePoint(0x2022)} ` }, { text: '3 years ago' }] } }),
      navigationEndpoint: { watchEndpoint: { videoId } }
    }
  }
}

function reelRow(videoId: string): Record<string, unknown> {
  return {
    reelItemRenderer: {
      videoId,
      headline: { simpleText: `Short ${videoId}` },
      thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${videoId}/oar2.jpg`, width: 405, height: 720 }] },
      viewCountText: { simpleText: '5K views' },
      navigationEndpoint: { reelWatchEndpoint: { videoId } }
    }
  }
}

interface FakePage {
  rows: unknown[]
  next?: FakePage
  /** Errors the next page is refused with, one per request, before it loads. */
  nextErrors?: Error[]
}

function fakePlaylist(page: FakePage): Record<string, unknown> {
  return {
    info: {
      title: 'A playlist',
      author: { id: channelId, name: 'A channel' },
      thumbnails: [{ url: 'https://i.ytimg.com/vi/plvideo0001/hqdefault.jpg', width: 480 }],
      total_items: '3 videos'
    },
    items: parseRawItems(page.rows),
    has_continuation: page.next !== undefined || (page.nextErrors?.length ?? 0) > 0,
    getContinuation: async () => {
      const error = page.nextErrors?.shift()
      if (error) throw error
      if (!page.next) throw new Error('none')
      return fakePlaylist(page.next)
    }
  }
}

function reader(page: FakePage): ReturnType<typeof createPlaylistReader> {
  return createPlaylistReader((() => Promise.resolve({ getPlaylist: async () => fakePlaylist(page) })) as unknown as GetInnertube)
}

describe('createPlaylistReader', () => {
  it('gives the playlist and its videos in order', async () => {
    const page = await reader({ rows: [videoRow('plvideo0001'), videoRow('plvideo0002')] }).videos({ playlistId })
    expect(page.playlist).toEqual({
      id: playlistId,
      title: 'A playlist',
      channelId,
      channelName: 'A channel',
      videoCountText: '3 videos',
      thumbnail: 'https://i.ytimg.com/vi/plvideo0001/hqdefault.jpg'
    })
    expect(page.videos).toEqual([
      {
        id: 'plvideo0001',
        title: 'Video plvideo0001',
        channelId,
        channelName: 'A channel',
        channelAvatar: '',
        durationText: '12:34',
        viewsText: '1.2M views',
        publishedText: '3 years ago',
        thumbnail: 'https://i.ytimg.com/vi/plvideo0001/hqdefault.jpg',
        isLive: false
      },
      expect.objectContaining({ id: 'plvideo0002' })
    ])
    expect(page.continuation).toBeUndefined()
  })

  it('leaves out videos that cannot play', async () => {
    const page = await reader({ rows: [videoRow('plvideo0001', { playable: false }), videoRow('plvideo0002')] }).videos({ playlistId })
    expect(page.videos.map((video) => video.id)).toEqual(['plvideo0002'])
  })

  it('gives empty texts for a video without the line under its title', async () => {
    const page = await reader({ rows: [videoRow('plvideo0001', { info: false })] }).videos({ playlistId })
    expect(page.videos[0]).toMatchObject({ viewsText: '', publishedText: '' })
  })

  it('reads a short listed the older way as a short', async () => {
    const page = await reader({ rows: [reelRow('plshort0001')] }).videos({ playlistId })
    expect(page.videos).toEqual([{
      id: 'plshort0001',
      title: 'Short plshort0001',
      channelId: '',
      channelName: '',
      channelAvatar: '',
      durationText: '',
      viewsText: '5K views',
      publishedText: '',
      thumbnail: 'https://i.ytimg.com/vi/plshort0001/oar2.jpg',
      isLive: false,
      isShort: true
    }])
  })

  it('keeps the token of a next page that failed to load, so it loads on the next request', async () => {
    const playlists = reader({ rows: [videoRow('plvideo0001')], next: { rows: [videoRow('plvideo0002')] }, nextErrors: [new Error('offline')] })
    const first = await playlists.videos({ playlistId })
    await expect(playlists.videos({ playlistId, continuation: first.continuation })).rejects.toThrow('offline')
    const second = await playlists.videos({ playlistId, continuation: first.continuation })
    expect(second.videos.map((video) => video.id)).toEqual(['plvideo0002'])
  })

  it('ends the list at a next page that holds nothing', async () => {
    const playlists = reader({
      rows: [videoRow('plvideo0001')],
      nextErrors: [new Error('Got empty continuation response. This is likely the end of the playlist.')]
    })
    const first = await playlists.videos({ playlistId })
    expect(await playlists.videos({ playlistId, continuation: first.continuation })).toEqual({ videos: [] })
    await expect(playlists.videos({ playlistId, continuation: first.continuation })).rejects.toThrow(PLAYLIST_EXPIRED_MESSAGE)
  })

  it('loads the next page once with the token of the page before', async () => {
    const playlists = reader({ rows: [videoRow('plvideo0001')], next: { rows: [videoRow('plvideo0002')] } })
    const first = await playlists.videos({ playlistId })
    expect(first.continuation).toMatch(/^[0-9a-f-]{36}$/)
    const second = await playlists.videos({ playlistId, continuation: first.continuation })
    expect(second.playlist).toBeUndefined()
    expect(second.videos.map((video) => video.id)).toEqual(['plvideo0002'])
    expect(second.continuation).toBeUndefined()
    await expect(playlists.videos({ playlistId, continuation: first.continuation })).rejects.toThrow(PLAYLIST_EXPIRED_MESSAGE)
  })

  it('gives an empty text for a video count YouTube does not show', async () => {
    const playlists = createPlaylistReader((() => Promise.resolve({
      getPlaylist: async () => ({ info: { total_items: 'N/A' }, items: [], has_continuation: false })
    })) as unknown as GetInnertube)
    expect((await playlists.videos({ playlistId })).playlist).toEqual({ id: playlistId, title: '', channelId: '', channelName: '', videoCountText: '', thumbnail: '' })
  })
})
