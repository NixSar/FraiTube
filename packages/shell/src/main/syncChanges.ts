import { IpcChannel } from '../shared/bridge'

/** The record tables a sync merge can change, each with the channels that tell the windows of it. */
const CHANNEL_OF_TABLE: Readonly<Record<string, string>> = {
  subscriptions: IpcChannel.subscriptionsChanged,
  history: IpcChannel.historyChanged,
  favorites: IpcChannel.favoritesChanged,
  playlists: IpcChannel.playlistsChanged,
  playlist_items: IpcChannel.playlistsChanged,
  search_history: IpcChannel.searchHistoryChanged
}

/** The channels that tell the windows what a merge changed, each once; settings are told key by key elsewhere. */
export function changeChannels(changedKeys: Readonly<Record<string, unknown>>): string[] {
  const channels = new Set<string>()
  for (const [table, channel] of Object.entries(CHANNEL_OF_TABLE)) {
    if (changedKeys[table]) {
      channels.add(channel)
    }
  }
  return [...channels]
}

/** Whether a merge changed the stored playlists or their videos. */
export function changedPlaylists(changedKeys: Readonly<Record<string, unknown>>): boolean {
  return Boolean(changedKeys['playlists'] || changedKeys['playlist_items'])
}
