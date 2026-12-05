import { mkdirSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createPlaylistsStore,
  PLAYLIST_FULL_MESSAGE,
  PLAYLIST_GONE_MESSAGE,
  playlistsSchema,
  TOO_MANY_PLAYLISTS_MESSAGE
} from '../../packages/shell/src/main/playlistsStore'
import {
  afterMove,
  inPlaylistOrder,
  isAnyPlaylistId,
  isHiddenVideos,
  isOwnPlaylistId,
  isPlaylistInfo,
  isPlaylistName,
  isPlaylistVideo,
  isStoredPlaylist,
  MAX_PLAYLISTS,
  MAX_PLAYLIST_NAME_LENGTH,
  MAX_PLAYLIST_VIDEOS,
  needsMoreVideos,
  playlistIdFrom,
  playlistSteps,
  playlistTitle,
  savedPlaylistInfo,
  UNTITLED_PLAYLIST,
  type PlaylistVideo
} from '../../packages/shell/src/shared/playlists'
import { openStorage, type Storage } from '../../packages/storage/src/index'
import { TEST_DATA_DIR } from '../paths'

const dir = join(TEST_DATA_DIR, 'playlists')
const opened: Storage[] = []
const files: string[] = []

function open(): Storage {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${randomUUID()}.db`)
  files.push(file)
  const storage = openStorage(file, [playlistsSchema])
  opened.push(storage)
  return storage
}

afterEach(() => {
  for (const storage of opened.splice(0)) {
    storage.close()
  }
  for (const file of files.splice(0)) {
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(file + suffix, { force: true })
    }
  }
})

function video(videoId: string): { videoId: string; title: string; channelId: string; channelName: string; durationSeconds: number } {
  return { videoId, title: `Video ${videoId}`, channelId: 'UChIs72whgZI9w6d6FhwGGHA', channelName: 'Gamers Nexus', durationSeconds: 600 }
}

const a = video('aaaaaaaaaaa')
const b = video('bbbbbbbbbbb')
const c = video('ccccccccccc')
const youtubeInfo = {
  id: 'PLabcdefghijklmnopqrstuvwxyz012345',
  title: 'A YouTube playlist',
  channelId: 'UChIs72whgZI9w6d6FhwGGHA',
  channelName: 'Gamers Nexus',
  videoCountText: '42 videos',
  thumbnail: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg'
}

function store(storage = open()): ReturnType<typeof createPlaylistsStore> {
  let time = 100
  return createPlaylistsStore(storage, () => time++)
}

describe('createPlaylistsStore', () => {
  it('creates playlists and lists them by name with their video counts and first video', () => {
    const playlists = store()
    const later = playlists.create('  Watch later  ')
    const builds = playlists.create('builds')
    playlists.add(later.id, a)
    playlists.add(later.id, b)
    expect(isOwnPlaylistId(later.id)).toBe(true)
    expect(playlists.list().map((playlist) => [playlist.name, playlist.videoCount, playlist.firstVideoId])).toEqual([
      ['builds', 0, undefined],
      ['Watch later', 2, a.videoId]
    ])
    expect(builds.createdAt).toBeGreaterThan(later.createdAt)
  })

  it('keeps videos in the order they were added, each once', () => {
    const playlists = store()
    const { id } = playlists.create('List')
    playlists.add(id, a)
    playlists.add(id, b)
    playlists.add(id, a)
    expect(playlists.videos(id).map((entry) => entry.videoId)).toEqual([a.videoId, b.videoId])
    expect(playlists.videos(id)[0]).toMatchObject({ title: a.title, channelName: 'Gamers Nexus', channelAvatar: '', durationSeconds: 600 })
  })

  it('moves a video one place and stops at the edges', () => {
    const playlists = store()
    const { id } = playlists.create('List')
    for (const entry of [a, b, c]) playlists.add(id, entry)
    const order = (): string[] => playlists.videos(id).map((entry) => entry.videoId)
    playlists.move(id, c.videoId, -1)
    expect(order()).toEqual([a.videoId, c.videoId, b.videoId])
    playlists.move(id, a.videoId, 1)
    expect(order()).toEqual([c.videoId, a.videoId, b.videoId])
    playlists.move(id, c.videoId, -1)
    playlists.move(id, b.videoId, 1)
    expect(order()).toEqual([c.videoId, a.videoId, b.videoId])
  })

  it('removes a video and adds the next one at the end', () => {
    const playlists = store()
    const { id } = playlists.create('List')
    for (const entry of [a, b]) playlists.add(id, entry)
    playlists.removeVideo(id, a.videoId)
    playlists.add(id, c)
    playlists.add(id, a)
    expect(playlists.videos(id).map((entry) => entry.videoId)).toEqual([b.videoId, c.videoId, a.videoId])
  })

  it('renames and removes a playlist, leaving removal markers for it and its videos', () => {
    const storage = open()
    const playlists = store(storage)
    const { id } = playlists.create('List')
    playlists.add(id, a)
    playlists.rename(id, ' Renamed ')
    expect(playlists.list()[0]?.name).toBe('Renamed')
    playlists.remove(id)
    expect(playlists.list()).toEqual([])
    expect(playlists.videos(id)).toEqual([])
    expect(storage.records('playlists').changesSince(0).map((record) => record.removed)).toEqual([true])
    expect(storage.records('playlist_items').changesSince(0).map((record) => [record.key, record.removed])).toEqual([[`${id}/${a.videoId}`, true]])
  })

  it('refuses a video for a playlist that does not exist, was removed or is YouTube\'s', () => {
    const playlists = store()
    playlists.saveYoutube(youtubeInfo)
    const removed = playlists.create('Removed')
    playlists.remove(removed.id)
    expect(() => playlists.add(youtubeInfo.id, a)).toThrow(PLAYLIST_GONE_MESSAGE)
    expect(() => playlists.add(randomUUID(), a)).toThrow(PLAYLIST_GONE_MESSAGE)
    expect(() => playlists.add(removed.id, a)).toThrow(PLAYLIST_GONE_MESSAGE)
    expect(playlists.videos(youtubeInfo.id)).toEqual([])
    expect(playlists.list().map((playlist) => playlist.videoCount)).toEqual([0])
  })

  it('moves a video past the hidden ones to the other side of the next shown one', () => {
    const playlists = store()
    const { id } = playlists.create('List')
    for (const entry of [a, b, c]) playlists.add(id, entry)
    const order = (): string[] => playlists.videos(id).map((entry) => entry.videoId)
    playlists.move(id, a.videoId, 1, [b.videoId])
    expect(order()).toEqual([b.videoId, c.videoId, a.videoId])
    playlists.move(id, a.videoId, -1, [c.videoId])
    expect(order()).toEqual([a.videoId, b.videoId, c.videoId])
    playlists.move(id, b.videoId, 1, [c.videoId])
    expect(order()).toEqual([a.videoId, b.videoId, c.videoId])
  })

  it('moves a video one place among videos a merge left in the same place', () => {
    const storage = open()
    const playlists = store(storage)
    const { id } = playlists.create('List')
    const items = storage.records<PlaylistVideo>('playlist_items')
    for (const entry of [a, b, c]) {
      items.put(`${id}/${entry.videoId}`, { ...entry, position: 1, addedAt: 1 })
    }
    const order = (): string[] => playlists.videos(id).map((entry) => entry.videoId)
    expect(order()).toEqual([a.videoId, b.videoId, c.videoId])
    playlists.move(id, c.videoId, -1)
    expect(order()).toEqual([a.videoId, c.videoId, b.videoId])
    playlists.move(id, c.videoId, -1)
    expect(order()).toEqual([c.videoId, a.videoId, b.videoId])
    playlists.move(id, c.videoId, 1)
    expect(order()).toEqual([a.videoId, c.videoId, b.videoId])
  })

  it('writes only the videos whose place a move changes', () => {
    const storage = open()
    const playlists = store(storage)
    const { id } = playlists.create('List')
    for (const entry of [a, b, c]) playlists.add(id, entry)
    const items = storage.records<PlaylistVideo>('playlist_items')
    const before = Math.max(...items.changesSince(0).map((record) => record.changedAt))
    playlists.move(id, c.videoId, -1)
    expect(items.changesSince(before).map((record) => record.key).sort()).toEqual([`${id}/${b.videoId}`, `${id}/${c.videoId}`])
  })

  it('removes the videos a merge left without their playlist, and no others', () => {
    const storage = open()
    const playlists = store(storage)
    const { id } = playlists.create('List')
    playlists.add(id, a)
    const gone = randomUUID()
    storage.records<PlaylistVideo>('playlist_items').put(`${gone}/${b.videoId}`, { ...b, position: 1, addedAt: 1 })
    expect(playlists.tidy()).toBe(true)
    expect(storage.records('playlist_items').list().map((record) => record.key)).toEqual([`${id}/${a.videoId}`])
    expect(playlists.tidy()).toBe(false)
  })

  it('refuses a playlist once the app stores as many as it can, and still saves one it has again', () => {
    const storage = open()
    const playlists = store(storage)
    playlists.saveYoutube(youtubeInfo)
    const stored = storage.records('playlists')
    for (let index = 1; index < MAX_PLAYLISTS; index++) {
      const id = randomUUID()
      stored.put(id, { id, name: `List ${index}`, createdAt: 1 })
    }
    expect(() => playlists.create('One more')).toThrow(TOO_MANY_PLAYLISTS_MESSAGE)
    expect(() => playlists.saveYoutube({ ...youtubeInfo, id: 'PLabcdefghijklmnopqrstuvwxyz012346' })).toThrow(TOO_MANY_PLAYLISTS_MESSAGE)
    expect(() => playlists.saveYoutube({ ...youtubeInfo, videoCountText: '43 videos' })).not.toThrow()
  })

  it('saves a YouTube playlist once, with its details, and removes it', () => {
    const playlists = store()
    playlists.saveYoutube(youtubeInfo)
    const first = playlists.list()[0]
    playlists.saveYoutube({ ...youtubeInfo, videoCountText: '43 videos' })
    expect(playlists.list()).toEqual([{
      id: youtubeInfo.id,
      name: 'A YouTube playlist',
      createdAt: first?.createdAt,
      youtube: { channelId: youtubeInfo.channelId, channelName: 'Gamers Nexus', videoCountText: '43 videos', thumbnail: youtubeInfo.thumbnail },
      videoCount: 0
    }])
    playlists.rename(youtubeInfo.id, 'Mine now')
    expect(playlists.list()[0]?.name).toBe('A YouTube playlist')
    playlists.remove(youtubeInfo.id)
    expect(playlists.list()).toEqual([])
  })

  it('refuses a video once the playlist is full', () => {
    const storage = open()
    const playlists = store(storage)
    const { id } = playlists.create('List')
    const items = storage.records<PlaylistVideo>('playlist_items')
    for (let index = 0; index < MAX_PLAYLIST_VIDEOS; index++) {
      const videoId = `v${String(index).padStart(10, '0')}`
      items.put(`${id}/${videoId}`, { ...video(videoId), position: index + 1, addedAt: 1 })
    }
    expect(() => playlists.add(id, a)).toThrow(PLAYLIST_FULL_MESSAGE)
  })

  it('keeps the videos two computers added to the same playlist, in a steady order', () => {
    const storage = open()
    const playlists = store(storage)
    const { id } = playlists.create('List')
    playlists.add(id, a)
    playlists.add(id, b)
    // Another computer's video arrives through sync in the place this computer gave its second one.
    storage.records<PlaylistVideo>('playlist_items').put(`${id}/${c.videoId}`, { ...c, position: 2, addedAt: 50 })
    expect(playlists.videos(id).map((entry) => entry.videoId)).toEqual([a.videoId, c.videoId, b.videoId])
    playlists.move(id, b.videoId, -1)
    expect(playlists.videos(id).map((entry) => entry.videoId)).toEqual([a.videoId, b.videoId, c.videoId])
  })
})

describe('playlist checks', () => {
  it('tells the app\'s own playlist IDs from YouTube\'s', () => {
    const ownId = randomUUID()
    expect(isOwnPlaylistId(ownId)).toBe(true)
    expect(isOwnPlaylistId(youtubeInfo.id)).toBe(false)
    expect(isAnyPlaylistId(ownId)).toBe(true)
    expect(isAnyPlaylistId(youtubeInfo.id)).toBe(true)
    expect(isAnyPlaylistId('RDdQw4w9WgXcQ')).toBe(false)
    expect(isAnyPlaylistId(7)).toBe(false)
  })

  it('accepts names that are not blank and not too long', () => {
    expect(isPlaylistName('Watch later')).toBe(true)
    expect(isPlaylistName('a'.repeat(MAX_PLAYLIST_NAME_LENGTH))).toBe(true)
    expect(isPlaylistName('   ')).toBe(false)
    expect(isPlaylistName('a'.repeat(MAX_PLAYLIST_NAME_LENGTH + 1))).toBe(false)
    expect(isPlaylistName(undefined)).toBe(false)
  })

  it('accepts a YouTube playlist to save only with a playlist ID, a title and safe details', () => {
    expect(isPlaylistInfo(youtubeInfo)).toBe(true)
    expect(isPlaylistInfo({ ...youtubeInfo, channelId: '', thumbnail: '' })).toBe(true)
    expect(isPlaylistInfo({ ...youtubeInfo, id: randomUUID() })).toBe(false)
    expect(isPlaylistInfo({ ...youtubeInfo, title: '' })).toBe(false)
    expect(isPlaylistInfo({ ...youtubeInfo, thumbnail: 'http://example.com/a.jpg' })).toBe(false)
    expect(isPlaylistInfo({ ...youtubeInfo, channelId: 'nope' })).toBe(false)
    expect(isPlaylistInfo(null)).toBe(false)
  })

  it('makes what YouTube sends for a playlist fit to save', () => {
    const long = { ...youtubeInfo, title: ` ${'a'.repeat(MAX_PLAYLIST_NAME_LENGTH + 20)} ` }
    expect(isPlaylistInfo(long)).toBe(false)
    expect(savedPlaylistInfo(long)).toEqual({ ...youtubeInfo, title: 'a'.repeat(MAX_PLAYLIST_NAME_LENGTH) })
    expect(savedPlaylistInfo({ ...youtubeInfo, title: '   ' }).title).toBe(UNTITLED_PLAYLIST)
    expect(savedPlaylistInfo({ ...youtubeInfo, channelId: 'VLnotachannel' }).channelId).toBe('')
    const odd = savedPlaylistInfo({ ...youtubeInfo, title: '', channelId: 'nope', channelName: 'n'.repeat(500), videoCountText: 'c'.repeat(80), thumbnail: 'http://example.com/a.jpg' })
    expect(odd).toMatchObject({ channelId: '', videoCountText: '', thumbnail: '' })
    expect(isPlaylistInfo(odd)).toBe(true)
    expect(savedPlaylistInfo(youtubeInfo)).toEqual(youtubeInfo)
  })

  it('shows "Playlist" for a playlist without a title', () => {
    expect(playlistTitle(undefined)).toBe(UNTITLED_PLAYLIST)
    expect(playlistTitle('  ')).toBe(UNTITLED_PLAYLIST)
    expect(playlistTitle(' Lectures ')).toBe('Lectures')
  })

  it('accepts as hidden videos only a list of video IDs', () => {
    expect(isHiddenVideos([])).toBe(true)
    expect(isHiddenVideos([a.videoId, b.videoId])).toBe(true)
    expect(isHiddenVideos([a.videoId, 'nope'])).toBe(false)
    expect(isHiddenVideos(a.videoId)).toBe(false)
    expect(isHiddenVideos(Array.from({ length: MAX_PLAYLIST_VIDEOS + 1 }, () => a.videoId))).toBe(false)
  })

  it('accepts a stored playlist only with a name, a time and an ID that fits its kind', () => {
    const ownId = randomUUID()
    const youtube = { channelId: '', channelName: '', videoCountText: '', thumbnail: '' }
    expect(isStoredPlaylist({ id: ownId, name: 'List', createdAt: 1 })).toBe(true)
    expect(isStoredPlaylist({ id: youtubeInfo.id, name: 'List', createdAt: 1, youtube })).toBe(true)
    expect(isStoredPlaylist({ id: youtubeInfo.id, name: 'List', createdAt: 1 })).toBe(false)
    expect(isStoredPlaylist({ id: ownId, name: 'List', createdAt: 1, youtube })).toBe(false)
    expect(isStoredPlaylist({ id: ownId, name: '', createdAt: 1 })).toBe(false)
    expect(isStoredPlaylist({ id: ownId, name: 'List', createdAt: '1' })).toBe(false)
    expect(isStoredPlaylist({ id: youtubeInfo.id, name: 'List', createdAt: 1, youtube: { ...youtube, thumbnail: 'javascript:alert(1)' } })).toBe(false)
    expect(isStoredPlaylist('List')).toBe(false)
  })

  it('accepts a playlist video only with a place and a time', () => {
    expect(isPlaylistVideo({ ...a, position: 1, addedAt: 1 })).toBe(true)
    expect(isPlaylistVideo(a)).toBe(false)
    expect(isPlaylistVideo({ ...a, position: Number.NaN, addedAt: 1 })).toBe(false)
    expect(isPlaylistVideo({ ...a, position: 1 })).toBe(false)
    expect(isPlaylistVideo({ ...a, videoId: 'nope', position: 1, addedAt: 1 })).toBe(false)
    expect(isPlaylistVideo(null)).toBe(false)
  })
})

describe('afterMove', () => {
  const list = [{ videoId: 'aaaaaaaaaaa' }, { videoId: 'bbbbbbbbbbb' }, { videoId: 'ccccccccccc' }]
  const ids = (videos: { videoId: string }[] | undefined): string[] | undefined => videos?.map((entry) => entry.videoId)

  it('gives the order after a move of one place', () => {
    expect(ids(afterMove(list, 'ccccccccccc', -1))).toEqual(['aaaaaaaaaaa', 'ccccccccccc', 'bbbbbbbbbbb'])
    expect(ids(afterMove(list, 'aaaaaaaaaaa', 1))).toEqual(['bbbbbbbbbbb', 'aaaaaaaaaaa', 'ccccccccccc'])
  })

  it('gives none at the edge, for a video not in the list, and when only hidden videos lie that way', () => {
    expect(afterMove(list, 'aaaaaaaaaaa', -1)).toBeUndefined()
    expect(afterMove(list, 'ccccccccccc', 1)).toBeUndefined()
    expect(afterMove(list, 'zzzzzzzzzzz', 1)).toBeUndefined()
    expect(afterMove(list, 'bbbbbbbbbbb', 1, ['ccccccccccc'])).toBeUndefined()
  })
})

describe('inPlaylistOrder', () => {
  it('orders by place, then by when added, then by video ID', () => {
    const at = (videoId: string, position: number, addedAt: number): PlaylistVideo => ({ ...video(videoId), position, addedAt })
    const ordered = inPlaylistOrder([at('ddddddddddd', 2, 9), at('ccccccccccc', 2, 5), at('bbbbbbbbbbb', 2, 5), at('aaaaaaaaaaa', 1, 99)])
    expect(ordered.map((entry) => entry.videoId)).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd'])
  })
})

describe('playlistSteps', () => {
  const ids = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']

  it('names the videos before and after the playing one', () => {
    expect(playlistSteps(ids, 'bbbbbbbbbbb')).toEqual({ previous: 'aaaaaaaaaaa', next: 'ccccccccccc' })
    expect(playlistSteps(ids, 'aaaaaaaaaaa')).toEqual({ next: 'bbbbbbbbbbb' })
    expect(playlistSteps(ids, 'ccccccccccc')).toEqual({ previous: 'bbbbbbbbbbb' })
  })

  it('names none for a video that is not in the list', () => {
    expect(playlistSteps(ids, 'zzzzzzzzzzz')).toEqual({})
    expect(playlistSteps(ids, undefined)).toEqual({})
    expect(playlistSteps([], 'aaaaaaaaaaa')).toEqual({})
  })
})

describe('needsMoreVideos', () => {
  const ids = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']

  it('asks for the next page while the playing video is the last one loaded, or not among them', () => {
    expect(needsMoreVideos(ids, 'ccccccccccc', true)).toBe(true)
    expect(needsMoreVideos(ids, 'zzzzzzzzzzz', true)).toBe(true)
    expect(needsMoreVideos([], 'aaaaaaaaaaa', true)).toBe(true)
  })

  it('asks for none while a video follows the playing one, or no page is left', () => {
    expect(needsMoreVideos(ids, 'bbbbbbbbbbb', true)).toBe(false)
    expect(needsMoreVideos(ids, 'ccccccccccc', false)).toBe(false)
    expect(needsMoreVideos(ids, 'zzzzzzzzzzz', false)).toBe(false)
    expect(needsMoreVideos(ids, undefined, true)).toBe(false)
  })

  it('counts only the videos that play as following the playing one', () => {
    expect(needsMoreVideos(ids, 'bbbbbbbbbbb', true, new Set(['ccccccccccc']))).toBe(true)
    expect(needsMoreVideos(ids, 'aaaaaaaaaaa', true, new Set(['bbbbbbbbbbb']))).toBe(false)
    expect(needsMoreVideos(ids, 'bbbbbbbbbbb', true, new Set(['bbbbbbbbbbb']))).toBe(false)
  })
})

describe('playlistIdFrom', () => {
  it('reads the ID of a playlist the app can open, and nothing from anything else', () => {
    expect(playlistIdFrom('PLabcdefghijklmnopqrstuvwxyz012345')).toBe('PLabcdefghijklmnopqrstuvwxyz012345')
    expect(playlistIdFrom('123e4567-e89b-42d3-a456-426614174000')).toBe('123e4567-e89b-42d3-a456-426614174000')
    expect(playlistIdFrom('RDl8qxFcaLSM4')).toBeUndefined()
    expect(playlistIdFrom(['PLabcdefghijklmnopqrstuvwxyz012345'])).toBeUndefined()
    expect(playlistIdFrom(undefined)).toBeUndefined()
  })
})
