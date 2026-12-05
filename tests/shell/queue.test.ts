import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlaylistPage, PlaylistRequest, VideoResult } from '../../packages/youtube/src/types'
import {
  closeQueue,
  MAX_PAGES_AHEAD,
  queue,
  queueQuery,
  queueReady,
  queueSteps,
  queueVideos,
  showQueue
} from '../../packages/shell/src/renderer/modules/playlists/queue'
import { loadSettings } from '../../packages/shell/src/renderer/settings'
import type { PlaylistSummary, PlaylistVideo } from '../../packages/shell/src/shared/playlists'
import { SettingKey } from '../../packages/shell/src/shared/settings'

const YOUTUBE_ID = 'PLabcdefghijklmnopqrstuvwxyz012345'
const OTHER_ID = 'PLabcdefghijklmnopqrstuvwxyz012346'
const OWN_ID = '123e4567-e89b-42d3-a456-426614174000'

function result(id: string, isShort = false): VideoResult {
  return { id, title: `Video ${id}`, channelId: '', channelName: 'A channel', channelAvatar: '', durationText: '1:00', viewsText: '', publishedText: '', thumbnail: '', isLive: false, ...(isShort ? { isShort: true } : {}) }
}

function ownVideo(videoId: string, position: number): PlaylistVideo {
  return { videoId, title: `Video ${videoId}`, channelId: '', channelName: 'A channel', durationSeconds: 60, position, addedAt: 1 }
}

function summary(id: string, name: string): PlaylistSummary {
  return { id, name, createdAt: 1, videoCount: 0 }
}

// The queue and the settings each listen once for as long as the module lives, so the listeners are kept here.
let announcePlaylists: () => void = () => undefined
let changeSetting: (key: string, value: unknown) => void = () => undefined

interface Bridge {
  getPlaylist: ReturnType<typeof vi.fn<(request: PlaylistRequest) => Promise<PlaylistPage>>>
  listPlaylists: ReturnType<typeof vi.fn<() => Promise<PlaylistSummary[]>>>
  listPlaylistVideos: ReturnType<typeof vi.fn<(playlistId: string) => Promise<PlaylistVideo[]>>>
}

function stubBridge(): Bridge {
  const bridge: Bridge = {
    getPlaylist: vi.fn(() => Promise.resolve({ videos: [] })),
    listPlaylists: vi.fn(() => Promise.resolve([])),
    listPlaylistVideos: vi.fn(() => Promise.resolve([]))
  }
  vi.stubGlobal('window', {
    fraitube: {
      ...bridge,
      onPlaylistsChanged: (listener: () => void) => { announcePlaylists = listener },
      getSettings: () => Promise.resolve({}),
      onSettingChanged: (listener: (key: string, value: unknown) => void) => { changeSetting = listener }
    }
  })
  return bridge
}

/** A YouTube playlist of pages, each asked for with the token of the page before. */
function pages(bridge: Bridge, ...all: VideoResult[][]): void {
  bridge.getPlaylist.mockImplementation((request) => {
    const index = request.continuation ? Number(request.continuation) : 0
    return Promise.resolve({
      ...(index === 0 ? { playlist: { id: request.playlistId, title: 'Lectures', channelId: '', channelName: '', videoCountText: '', thumbnail: '' } } : {}),
      videos: all[index] ?? [],
      ...(index + 1 < all.length ? { continuation: String(index + 1) } : {})
    })
  })
}

const ids = (): string[] => queueVideos.value.map((video) => video.videoId)

let bridge: Bridge

beforeEach(async () => {
  bridge = stubBridge()
  await loadSettings()
})

afterEach(() => {
  closeQueue()
  changeSetting(SettingKey.showShorts, false)
  vi.unstubAllGlobals()
})

describe('a YouTube playlist that plays', () => {
  it('loads its first page, with its title and the videos before and after the playing one', async () => {
    pages(bridge, [result('aaaaaaaaaaa'), result('bbbbbbbbbbb'), result('ccccccccccc')])
    await showQueue(YOUTUBE_ID, 'bbbbbbbbbbb')
    expect(queue.value).toMatchObject({ playlistId: YOUTUBE_ID, title: 'Lectures', loading: false, error: '' })
    expect(ids()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'])
    expect(queueSteps('bbbbbbbbbbb')).toEqual({ previous: 'aaaaaaaaaaa', next: 'ccccccccccc' })
    expect(queueSteps('zzzzzzzzzzz')).toBeUndefined()
    expect(bridge.getPlaylist).toHaveBeenCalledTimes(1)
  })

  it('loads the next page while the playing video is the last one loaded, each video once', async () => {
    pages(bridge, [result('aaaaaaaaaaa'), result('bbbbbbbbbbb')], [result('bbbbbbbbbbb'), result('ccccccccccc')], [result('ddddddddddd')])
    await showQueue(YOUTUBE_ID, 'bbbbbbbbbbb')
    expect(ids()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'])
    expect(queueSteps('bbbbbbbbbbb')?.next).toBe('ccccccccccc')
    expect(queue.value?.continuation).toBe('2')
    await showQueue(YOUTUBE_ID, 'ccccccccccc')
    expect(queueSteps('ccccccccccc')?.next).toBe('ddddddddddd')
    expect(queue.value?.continuation).toBeUndefined()
    expect(bridge.getPlaylist).toHaveBeenCalledTimes(3)
  })

  it('keeps the token of a page that failed to load and asks for it again with the next video', async () => {
    pages(bridge, [result('aaaaaaaaaaa')], [result('bbbbbbbbbbb')])
    const working = bridge.getPlaylist.getMockImplementation()!
    bridge.getPlaylist.mockImplementation((request) => (request.continuation ? Promise.reject(new Error('offline')) : working(request)))
    await showQueue(YOUTUBE_ID, 'aaaaaaaaaaa')
    expect(ids()).toEqual(['aaaaaaaaaaa'])
    expect(queue.value?.continuation).toBe('1')
    expect(queue.value?.error).toBe('')
    expect(bridge.getPlaylist).toHaveBeenCalledTimes(2)
    bridge.getPlaylist.mockImplementation(working)
    await showQueue(YOUTUBE_ID, 'aaaaaaaaaaa')
    expect(ids()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb'])
  })

  it('stops looking for a video that is not in the playlist after a set number of pages', async () => {
    const many = Array.from({ length: MAX_PAGES_AHEAD + 5 }, (_, index) => [result(`video${String(index).padStart(6, '0')}`)])
    pages(bridge, ...many)
    await showQueue(YOUTUBE_ID, 'zzzzzzzzzzz')
    expect(bridge.getPlaylist).toHaveBeenCalledTimes(1 + MAX_PAGES_AHEAD)
    expect(queueSteps('zzzzzzzzzzz')).toBeUndefined()
  })

  it('loads no further page for a playing short that is hidden, while a video that plays follows it', async () => {
    pages(bridge, [result('aaaaaaaaaaa'), result('shortaaaaa1', true), result('ccccccccccc')], [result('ddddddddddd')])
    await showQueue(YOUTUBE_ID, 'shortaaaaa1')
    expect(bridge.getPlaylist).toHaveBeenCalledTimes(1)
    expect(ids()).toEqual(['aaaaaaaaaaa', 'ccccccccccc'])
  })

  it('loads on past hidden shorts until a video that plays follows the playing one', async () => {
    pages(bridge, [result('aaaaaaaaaaa'), result('shortaaaaa1', true)], [result('shortaaaaa2', true)], [result('ddddddddddd')], [result('eeeeeeeeeee')])
    await showQueue(YOUTUBE_ID, 'aaaaaaaaaaa')
    expect(bridge.getPlaylist).toHaveBeenCalledTimes(3)
    expect(queueSteps('aaaaaaaaaaa')).toEqual({ next: 'ddddddddddd' })
  })

  it('lists and plays shorts while Show Shorts is on, and marks them in the address', async () => {
    changeSetting(SettingKey.showShorts, true)
    pages(bridge, [result('aaaaaaaaaaa'), result('shortaaaaa1', true)])
    await showQueue(YOUTUBE_ID, 'aaaaaaaaaaa')
    expect(queueSteps('aaaaaaaaaaa')).toEqual({ next: 'shortaaaaa1' })
    expect(queueQuery('shortaaaaa1')).toEqual({ short: '1', list: YOUTUBE_ID })
    expect(queueQuery('aaaaaaaaaaa')).toEqual({ list: YOUTUBE_ID })
  })

  it('drops the result of a playlist that loads after another one was opened', async () => {
    let finish: (page: PlaylistPage) => void = () => undefined
    bridge.getPlaylist.mockImplementation((request) => (request.playlistId === YOUTUBE_ID
      ? new Promise((resolve) => { finish = resolve })
      : Promise.resolve({ videos: [result('bbbbbbbbbbb')] })))
    const first = showQueue(YOUTUBE_ID, 'aaaaaaaaaaa')
    await showQueue(OTHER_ID, 'bbbbbbbbbbb')
    finish({ videos: [result('aaaaaaaaaaa')] })
    await first
    expect(queue.value?.playlistId).toBe(OTHER_ID)
    expect(ids()).toEqual(['bbbbbbbbbbb'])
  })

  it('shows why it could not load, and loads again when asked again', async () => {
    bridge.getPlaylist.mockRejectedValueOnce(new Error('The playlist does not exist.'))
    await showQueue(YOUTUBE_ID, 'aaaaaaaaaaa')
    expect(queue.value).toMatchObject({ loading: false, error: 'The playlist does not exist.', videos: [] })
    pages(bridge, [result('aaaaaaaaaaa')])
    await showQueue(YOUTUBE_ID, 'aaaaaaaaaaa')
    expect(queue.value?.error).toBe('')
    expect(ids()).toEqual(['aaaaaaaaaaa'])
  })

  it('is not loaded again for the next video of the same playlist', async () => {
    pages(bridge, [result('aaaaaaaaaaa'), result('bbbbbbbbbbb'), result('ccccccccccc')])
    await showQueue(YOUTUBE_ID, 'aaaaaaaaaaa')
    await showQueue(YOUTUBE_ID, 'bbbbbbbbbbb')
    expect(bridge.getPlaylist).toHaveBeenCalledTimes(1)
  })
})

describe('one of the user\'s own playlists that plays', () => {
  it('loads with its name and videos', async () => {
    bridge.listPlaylists.mockResolvedValue([summary(OWN_ID, 'Watch later')])
    bridge.listPlaylistVideos.mockResolvedValue([ownVideo('aaaaaaaaaaa', 1), ownVideo('bbbbbbbbbbb', 2)])
    await showQueue(OWN_ID, 'aaaaaaaaaaa')
    expect(queue.value).toMatchObject({ playlistId: OWN_ID, title: 'Watch later', loading: false })
    expect(queueSteps('aaaaaaaaaaa')).toEqual({ next: 'bbbbbbbbbbb' })
    expect(bridge.getPlaylist).not.toHaveBeenCalled()
  })

  it('shows a change made to it', async () => {
    bridge.listPlaylists.mockResolvedValue([summary(OWN_ID, 'Watch later')])
    bridge.listPlaylistVideos.mockResolvedValue([ownVideo('aaaaaaaaaaa', 1)])
    await showQueue(OWN_ID, 'aaaaaaaaaaa')
    bridge.listPlaylistVideos.mockResolvedValue([ownVideo('bbbbbbbbbbb', 1), ownVideo('aaaaaaaaaaa', 2)])
    announcePlaylists()
    await queueReady()
    expect(ids()).toEqual(['bbbbbbbbbbb', 'aaaaaaaaaaa'])
  })

  it('stops playing as a playlist once it is deleted', async () => {
    bridge.listPlaylists.mockResolvedValue([summary(OWN_ID, 'Watch later')])
    bridge.listPlaylistVideos.mockResolvedValue([ownVideo('aaaaaaaaaaa', 1)])
    await showQueue(OWN_ID, 'aaaaaaaaaaa')
    bridge.listPlaylists.mockResolvedValue([])
    bridge.listPlaylistVideos.mockResolvedValue([])
    announcePlaylists()
    await queueReady()
    expect(queue.value).toBeUndefined()
    expect(queueSteps('aaaaaaaaaaa')).toBeUndefined()
  })

  it('keeps its list when a reload fails', async () => {
    bridge.listPlaylists.mockResolvedValue([summary(OWN_ID, 'Watch later')])
    bridge.listPlaylistVideos.mockResolvedValue([ownVideo('aaaaaaaaaaa', 1)])
    await showQueue(OWN_ID, 'aaaaaaaaaaa')
    bridge.listPlaylistVideos.mockRejectedValue(new Error('offline'))
    announcePlaylists()
    await queueReady()
    expect(ids()).toEqual(['aaaaaaaaaaa'])
  })
})

describe('closeQueue', () => {
  it('ends the playlist, and a load that finishes afterwards changes nothing', async () => {
    let finish: (page: PlaylistPage) => void = () => undefined
    bridge.getPlaylist.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const loading = showQueue(YOUTUBE_ID, 'aaaaaaaaaaa')
    closeQueue()
    finish({ videos: [result('aaaaaaaaaaa')] })
    await loading
    expect(queue.value).toBeUndefined()
    expect(queueQuery('aaaaaaaaaaa')).toBeUndefined()
  })
})
