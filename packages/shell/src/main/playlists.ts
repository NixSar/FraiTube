import { BrowserWindow, ipcMain } from 'electron'
import { IpcChannel } from '../shared/bridge'
import { fromAppWindow } from './appWindow'
import { playlistRequests, REFUSED_MESSAGE, type PlaylistRequests } from './playlistRequests'
import type { PlaylistsStore } from './playlistsStore'

function announceChange(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IpcChannel.playlistsChanged)
  }
}

/** Each channel with the request it runs; only app windows are answered. */
export function registerPlaylistsHandlers(store: PlaylistsStore): void {
  const requests = playlistRequests(store, announceChange)
  const channels: Record<string, keyof PlaylistRequests> = {
    [IpcChannel.listPlaylists]: 'list',
    [IpcChannel.createPlaylist]: 'create',
    [IpcChannel.renamePlaylist]: 'rename',
    [IpcChannel.removePlaylist]: 'remove',
    [IpcChannel.savePlaylist]: 'save',
    [IpcChannel.listPlaylistVideos]: 'videos',
    [IpcChannel.addToPlaylist]: 'add',
    [IpcChannel.removeFromPlaylist]: 'removeVideo',
    [IpcChannel.movePlaylistVideo]: 'move'
  }
  for (const [channel, name] of Object.entries(channels)) {
    const request = requests[name] as (...args: unknown[]) => unknown
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!fromAppWindow(event)) {
        throw new Error(REFUSED_MESSAGE)
      }
      return request(...args)
    })
  }
}
