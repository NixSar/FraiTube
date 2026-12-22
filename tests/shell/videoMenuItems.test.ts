import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useVideoMenu } from '../../packages/shell/src/renderer/components/videoMenuItems'
import type { HistoryVideo } from '../../packages/shell/src/shared/history'

const video: HistoryVideo = { videoId: 'aaaaaaaaaaa', title: 'Video', channelId: '', channelName: 'Channel', durationSeconds: 0 }

describe('useVideoMenu', () => {
  const openWindow = vi.fn()
  const markWatched = vi.fn(() => Promise.resolve())
  const addFavorite = vi.fn(() => Promise.resolve())

  beforeEach(() => {
    vi.stubGlobal('window', {
      fraitube: {
        openWindow,
        markWatched,
        addFavorite,
        listHistory: () => Promise.resolve([]),
        listFavorites: () => Promise.resolve([]),
        onHistoryChanged: () => () => undefined,
        onHistoryPositionSaved: () => () => undefined,
        onFavoritesChanged: () => () => undefined
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('offers the four items, each for the given video', () => {
    const items = useVideoMenu().menuItems(video)
    expect(items.map((item) => item.label)).toEqual(['Play in new window', 'Mark as watched', 'Add to favorites', 'Add to playlist'])
    items[0]?.run()
    items[1]?.run()
    items[2]?.run()
    expect(openWindow).toHaveBeenCalledWith('/watch/aaaaaaaaaaa')
    expect(markWatched).toHaveBeenCalledWith(video)
    expect(addFavorite).toHaveBeenCalledWith(video)
  })

  it('opens a short marked as a short', () => {
    useVideoMenu().menuItems({ ...video, short: true })[0]?.run()
    expect(openWindow).toHaveBeenCalledWith('/watch/aaaaaaaaaaa?short=1')
  })

  it('opens a playlist\'s video so that it plays on through the playlist', () => {
    useVideoMenu().menuItems(video, 'PLabcdefghijklmnopqrstuvwxyz012345')[0]?.run()
    expect(openWindow).toHaveBeenCalledWith('/watch/aaaaaaaaaaa?list=PLabcdefghijklmnopqrstuvwxyz012345')
  })
})

describe('the pages', () => {
  const renderer = join(process.cwd(), 'packages', 'shell', 'src', 'renderer')
  const files = readdirSync(renderer, { recursive: true, encoding: 'utf8' })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => /\.(vue|ts)$/.test(name))
    .map((name) => ({ name, text: readFileSync(join(renderer, name), 'utf8') }))

  /** Where the single items are defined and put together. */
  const MENU_FILES = [
    'components/videoMenu.ts',
    'components/videoMenuItems.ts',
    'modules/favorites/store.ts',
    'modules/history/progress.ts',
    'modules/playlists/store.ts'
  ]

  it('put no video menu together themselves', () => {
    const own = files.filter(({ name, text }) =>
      !MENU_FILES.includes(name) && /\b(playInNewWindowItem|useWatchedMenuItem|useFavoriteMenuItem|addToPlaylistItem)\b/.test(text))
    expect(own.map(({ name }) => name)).toEqual([])
  })

  it('give every video card the shared menu', () => {
    const cards = files.flatMap(({ name, text }) => [...text.matchAll(/<VideoCard\b[^]*?\/?>\n/g)].map(([card]) => ({ name, card })))
    expect(new Set(cards.map(({ name }) => name)).size).toBe(7)
    expect(cards.filter(({ card }) => !card.includes(':menu-items="menuItems(')).map(({ name }) => name)).toEqual([])
  })
})
