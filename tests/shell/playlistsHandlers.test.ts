import { beforeEach, describe, expect, it, vi } from 'vitest'
import { playlistRequests, REFUSED_MESSAGE, type PlaylistRequests } from '../../packages/shell/src/main/playlistRequests'
import type { PlaylistsStore } from '../../packages/shell/src/main/playlistsStore'

const OWN = '123e4567-e89b-42d3-a456-426614174000'
const YOUTUBE = 'PLabcdefghijklmnopqrstuvwxyz012345'
const VIDEO = 'aaaaaaaaaaa'
const video = { videoId: VIDEO, title: 'A video', channelId: '', channelName: 'A channel', durationSeconds: 60 }
const info = { id: YOUTUBE, title: 'Lectures', channelId: '', channelName: '', videoCountText: '', thumbnail: '' }

function fakeStore(): { [Key in keyof PlaylistsStore]: ReturnType<typeof vi.fn> } {
  return {
    list: vi.fn(() => []),
    create: vi.fn((name: string) => ({ id: OWN, name, createdAt: 1 })),
    rename: vi.fn(),
    remove: vi.fn(),
    saveYoutube: vi.fn(),
    videos: vi.fn(() => []),
    add: vi.fn(),
    removeVideo: vi.fn(),
    move: vi.fn(),
    tidy: vi.fn(() => false)
  }
}

let store: ReturnType<typeof fakeStore>
let announce: ReturnType<typeof vi.fn<() => void>>
let requests: PlaylistRequests

beforeEach(() => {
  store = fakeStore()
  announce = vi.fn()
  requests = playlistRequests(store as unknown as PlaylistsStore, announce)
})

describe('the requests to the stored playlists', () => {
  it('pass a checked request to the store and tell the pages of the change', () => {
    expect(requests.create('List')).toEqual({ id: OWN, name: 'List', createdAt: 1 })
    requests.rename(OWN, 'Renamed')
    requests.remove(YOUTUBE)
    requests.save(info)
    requests.add(OWN, video)
    requests.removeVideo(OWN, VIDEO)
    requests.move(OWN, VIDEO, -1, ['bbbbbbbbbbb'])
    requests.move(OWN, VIDEO, 1)
    expect(store.create).toHaveBeenCalledWith('List')
    expect(store.rename).toHaveBeenCalledWith(OWN, 'Renamed')
    expect(store.remove).toHaveBeenCalledWith(YOUTUBE)
    expect(store.saveYoutube).toHaveBeenCalledWith(info)
    expect(store.add).toHaveBeenCalledWith(OWN, video)
    expect(store.removeVideo).toHaveBeenCalledWith(OWN, VIDEO)
    expect(store.move).toHaveBeenNthCalledWith(1, OWN, VIDEO, -1, ['bbbbbbbbbbb'])
    expect(store.move).toHaveBeenNthCalledWith(2, OWN, VIDEO, 1, [])
    expect(announce).toHaveBeenCalledTimes(8)
  })

  it('list without telling the pages of a change', () => {
    requests.list()
    requests.videos(OWN)
    expect(store.list).toHaveBeenCalledTimes(1)
    expect(store.videos).toHaveBeenCalledWith(OWN)
    expect(announce).not.toHaveBeenCalled()
  })

  it('tell the pages of no change when the store refuses it', () => {
    store.add.mockImplementation(() => { throw new Error('This playlist is full.') })
    expect(() => requests.add(OWN, video)).toThrow('This playlist is full.')
    expect(announce).not.toHaveBeenCalled()
  })

  it.each<[string, (asked: PlaylistRequests) => unknown]>([
    ['a blank name', (asked) => asked.create('   ')],
    ['a name that is no text', (asked) => asked.create(7)],
    ['a rename of a YouTube playlist', (asked) => asked.rename(YOUTUBE, 'Mine')],
    ['a rename to a blank name', (asked) => asked.rename(OWN, '')],
    ['a removal of something that is no playlist', (asked) => asked.remove('RDmix0000001')],
    ['a saved playlist with one of the app\'s own IDs', (asked) => asked.save({ ...info, id: OWN })],
    ['a saved playlist with an unsafe thumbnail', (asked) => asked.save({ ...info, thumbnail: 'http://example.com/a.jpg' })],
    ['the videos of a YouTube playlist', (asked) => asked.videos(YOUTUBE)],
    ['a video for a YouTube playlist', (asked) => asked.add(YOUTUBE, video)],
    ['a video that is none', (asked) => asked.add(OWN, { ...video, videoId: 'nope' })],
    ['a removal of a video ID that is none', (asked) => asked.removeVideo(OWN, 'nope')],
    ['a move in a direction that is none', (asked) => asked.move(OWN, VIDEO, 2)],
    ['a move of a video ID that is none', (asked) => asked.move(OWN, 'nope', 1)],
    ['a move with hidden videos that are no list of video IDs', (asked) => asked.move(OWN, VIDEO, 1, ['nope'])],
    ['a move with hidden videos that are no list', (asked) => asked.move(OWN, VIDEO, 1, VIDEO)]
  ])('refuse %s', (_what, ask) => {
    expect(() => ask(requests)).toThrow(REFUSED_MESSAGE)
    for (const used of Object.values(store)) {
      expect(used).not.toHaveBeenCalled()
    }
    expect(announce).not.toHaveBeenCalled()
  })
})
