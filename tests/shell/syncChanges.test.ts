import { describe, expect, it } from 'vitest'
import { changeChannels, changedPlaylists } from '../../packages/shell/src/main/syncChanges'
import { IpcChannel } from '../../packages/shell/src/shared/bridge'

describe('changeChannels', () => {
  it('names the channel of every table a merge changed', () => {
    expect(changeChannels({ subscriptions: ['a'], history: ['b'], favorites: ['c'], search_history: ['d'] })).toEqual([
      IpcChannel.subscriptionsChanged,
      IpcChannel.historyChanged,
      IpcChannel.favoritesChanged,
      IpcChannel.searchHistoryChanged
    ])
  })

  it('names the playlists channel once for playlists and their videos', () => {
    expect(changeChannels({ playlists: ['a'], playlist_items: ['b'] })).toEqual([IpcChannel.playlistsChanged])
    expect(changeChannels({ playlist_items: ['b'] })).toEqual([IpcChannel.playlistsChanged])
  })

  it('names none for settings alone or for nothing', () => {
    expect(changeChannels({ settings: ['theme'] })).toEqual([])
    expect(changeChannels({})).toEqual([])
  })
})

describe('changedPlaylists', () => {
  it('is true when a merge changed playlists or their videos', () => {
    expect(changedPlaylists({ playlists: ['a'] })).toBe(true)
    expect(changedPlaylists({ playlist_items: ['a'] })).toBe(true)
    expect(changedPlaylists({ favorites: ['a'] })).toBe(false)
  })
})
