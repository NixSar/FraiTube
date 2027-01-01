import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { SettingValue } from '@fraitube/app-api/settings'
import { IpcChannel, type FeedProgress, type FraiTubeBridge } from '../shared/bridge'
import type { BackupStatus } from '../shared/backupSettings'
import type { SyncStatus } from '../shared/syncSettings'
import type { DownloadState, UpdateState } from '../shared/updates'

const bridge: FraiTubeBridge = {
  openWindow(path) {
    ipcRenderer.send(IpcChannel.openWindow, path)
  },
  fetch(request) {
    return ipcRenderer.invoke(IpcChannel.fetch, request)
  },
  getPlayback(videoId, fresh, streamRefused) {
    return ipcRenderer.invoke(IpcChannel.playback, videoId, fresh, streamRefused)
  },
  getVideoDetails(videoId) {
    return ipcRenderer.invoke(IpcChannel.videoDetails, videoId)
  },
  refreshPoToken(videoId) {
    return ipcRenderer.invoke(IpcChannel.refreshPoToken, videoId)
  },
  search(request) {
    return ipcRenderer.invoke(IpcChannel.search, request)
  },
  getSearchSuggestions(text) {
    return ipcRenderer.invoke(IpcChannel.searchSuggestions, text)
  },
  getChannelVideos(request) {
    return ipcRenderer.invoke(IpcChannel.channelVideos, request)
  },
  getPlaylist(request) {
    return ipcRenderer.invoke(IpcChannel.playlist, request)
  },
  getCaptions(videoId, trackId) {
    return ipcRenderer.invoke(IpcChannel.captions, videoId, trackId)
  },
  getComments(request) {
    return ipcRenderer.invoke(IpcChannel.comments, request)
  },
  reloadStreaming(videoId, reloadToken) {
    return ipcRenderer.invoke(IpcChannel.reloadStreaming, videoId, reloadToken)
  },
  getSettings() {
    return ipcRenderer.invoke(IpcChannel.getSettings)
  },
  setSetting(key, value) {
    return ipcRenderer.invoke(IpcChannel.setSetting, key, value)
  },
  onSettingChanged(listener) {
    const handler = (_event: IpcRendererEvent, key: string, value: SettingValue): void => listener(key, value)
    ipcRenderer.on(IpcChannel.settingChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.settingChanged, handler)
    }
  },
  listSubscriptions() {
    return ipcRenderer.invoke(IpcChannel.listSubscriptions)
  },
  subscribe(channel) {
    return ipcRenderer.invoke(IpcChannel.subscribe, channel)
  },
  unsubscribe(channelId) {
    return ipcRenderer.invoke(IpcChannel.unsubscribe, channelId)
  },
  clearSubscriptions() {
    return ipcRenderer.invoke(IpcChannel.clearSubscriptions)
  },
  importSubscriptions() {
    return ipcRenderer.invoke(IpcChannel.importSubscriptions)
  },
  getFeed(refresh) {
    return ipcRenderer.invoke(IpcChannel.feed, refresh)
  },
  onFeedProgress(listener) {
    const handler = (_event: IpcRendererEvent, progress: FeedProgress): void => listener(progress)
    ipcRenderer.on(IpcChannel.feedProgress, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.feedProgress, handler)
    }
  },
  onSubscriptionsChanged(listener) {
    const handler = (): void => listener()
    ipcRenderer.on(IpcChannel.subscriptionsChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.subscriptionsChanged, handler)
    }
  },
  listHistory() {
    return ipcRenderer.invoke(IpcChannel.listHistory)
  },
  recordHistory(video) {
    return ipcRenderer.invoke(IpcChannel.recordHistory, video)
  },
  saveHistoryPosition(videoId, positionSeconds) {
    ipcRenderer.send(IpcChannel.saveHistoryPosition, videoId, positionSeconds)
  },
  removeHistory(videoId) {
    return ipcRenderer.invoke(IpcChannel.removeHistory, videoId)
  },
  markWatched(video) {
    return ipcRenderer.invoke(IpcChannel.markWatched, video)
  },
  markUnwatched(videoId) {
    return ipcRenderer.invoke(IpcChannel.markUnwatched, videoId)
  },
  clearHistory() {
    return ipcRenderer.invoke(IpcChannel.clearHistory)
  },
  importHistory() {
    return ipcRenderer.invoke(IpcChannel.importHistory)
  },
  onHistoryChanged(listener) {
    const handler = (): void => listener()
    ipcRenderer.on(IpcChannel.historyChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.historyChanged, handler)
    }
  },
  listFavorites() {
    return ipcRenderer.invoke(IpcChannel.listFavorites)
  },
  addFavorite(video) {
    return ipcRenderer.invoke(IpcChannel.addFavorite, video)
  },
  removeFavorite(videoId) {
    return ipcRenderer.invoke(IpcChannel.removeFavorite, videoId)
  },
  onFavoritesChanged(listener) {
    const handler = (): void => listener()
    ipcRenderer.on(IpcChannel.favoritesChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.favoritesChanged, handler)
    }
  },
  listPlaylists() {
    return ipcRenderer.invoke(IpcChannel.listPlaylists)
  },
  createPlaylist(name) {
    return ipcRenderer.invoke(IpcChannel.createPlaylist, name)
  },
  renamePlaylist(playlistId, name) {
    return ipcRenderer.invoke(IpcChannel.renamePlaylist, playlistId, name)
  },
  removePlaylist(playlistId) {
    return ipcRenderer.invoke(IpcChannel.removePlaylist, playlistId)
  },
  savePlaylist(info) {
    return ipcRenderer.invoke(IpcChannel.savePlaylist, info)
  },
  listPlaylistVideos(playlistId) {
    return ipcRenderer.invoke(IpcChannel.listPlaylistVideos, playlistId)
  },
  addToPlaylist(playlistId, video) {
    return ipcRenderer.invoke(IpcChannel.addToPlaylist, playlistId, video)
  },
  removeFromPlaylist(playlistId, videoId) {
    return ipcRenderer.invoke(IpcChannel.removeFromPlaylist, playlistId, videoId)
  },
  movePlaylistVideo(playlistId, videoId, direction, hidden) {
    return ipcRenderer.invoke(IpcChannel.movePlaylistVideo, playlistId, videoId, direction, hidden ?? [])
  },
  onPlaylistsChanged(listener) {
    const handler = (): void => listener()
    ipcRenderer.on(IpcChannel.playlistsChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.playlistsChanged, handler)
    }
  },
  listSearchHistory() {
    return ipcRenderer.invoke(IpcChannel.listSearchHistory)
  },
  addSearch(query) {
    return ipcRenderer.invoke(IpcChannel.addSearch, query)
  },
  removeSearch(query) {
    return ipcRenderer.invoke(IpcChannel.removeSearch, query)
  },
  clearSearchHistory() {
    return ipcRenderer.invoke(IpcChannel.clearSearchHistory)
  },
  onSearchHistoryChanged(listener) {
    const handler = (): void => listener()
    ipcRenderer.on(IpcChannel.searchHistoryChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.searchHistoryChanged, handler)
    }
  },
  getAppInfo() {
    return ipcRenderer.invoke(IpcChannel.appInfo)
  },
  openDataFolder() {
    ipcRenderer.send(IpcChannel.openDataFolder)
  },
  getUpdateState() {
    return ipcRenderer.invoke(IpcChannel.updateState)
  },
  checkForUpdates() {
    return ipcRenderer.invoke(IpcChannel.checkForUpdates)
  },
  downloadUpdate() {
    return ipcRenderer.invoke(IpcChannel.downloadUpdate)
  },
  installUpdate() {
    return ipcRenderer.invoke(IpcChannel.installUpdate)
  },
  onUpdateStateChanged(listener) {
    const handler = (_event: IpcRendererEvent, state: UpdateState): void => listener(state)
    ipcRenderer.on(IpcChannel.updateStateChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.updateStateChanged, handler)
    }
  },
  onUpdateDownloadChanged(listener) {
    const handler = (_event: IpcRendererEvent, download: DownloadState): void => listener(download)
    ipcRenderer.on(IpcChannel.updateDownloadChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.updateDownloadChanged, handler)
    }
  },
  onHistoryPositionSaved(listener) {
    const handler = (_event: IpcRendererEvent, videoId: string, positionSeconds: number): void => listener(videoId, positionSeconds)
    ipcRenderer.on(IpcChannel.historyPositionSaved, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.historyPositionSaved, handler)
    }
  },
  getSponsorSegments(videoId) {
    return ipcRenderer.invoke(IpcChannel.sponsorSegments, videoId)
  },
  onPauseRequested(listener) {
    const handler = (): void => listener()
    ipcRenderer.on(IpcChannel.pausePlayback, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.pausePlayback, handler)
    }
  },
  openPip(videoId, seconds, subtitles, list, audio) {
    ipcRenderer.send(IpcChannel.openPip, videoId, seconds, subtitles, list, audio)
  },
  closePip() {
    ipcRenderer.send(IpcChannel.closePip)
  },
  pipBack(videoId, seconds, subtitles, list, audio) {
    ipcRenderer.send(IpcChannel.pipBack, videoId, seconds, subtitles, list, audio)
  },
  movePip(dx, dy) {
    ipcRenderer.send(IpcChannel.movePip, dx, dy)
  },
  onPipReturned(listener) {
    const handler = (_event: IpcRendererEvent, videoId: string, seconds: number, subtitles: string, list?: string, audio?: string): void => listener(videoId, seconds, subtitles, list, audio)
    ipcRenderer.on(IpcChannel.pipReturned, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.pipReturned, handler)
    }
  },
  takeOverPlayback() {
    return ipcRenderer.invoke(IpcChannel.takeOverPlayback)
  },
  onHandOverRequested(listener) {
    const handler = (_event: IpcRendererEvent, requestId: number): void => {
      ipcRenderer.send(IpcChannel.handedOver, requestId, listener())
    }
    ipcRenderer.on(IpcChannel.handOverRequested, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.handOverRequested, handler)
    }
  },
  getSyncStatus() {
    return ipcRenderer.invoke(IpcChannel.syncStatus)
  },
  syncNow() {
    return ipcRenderer.invoke(IpcChannel.syncNow)
  },
  chooseSyncFolder() {
    return ipcRenderer.invoke(IpcChannel.chooseSyncFolder)
  },
  chooseRcloneProgram() {
    return ipcRenderer.invoke(IpcChannel.chooseRcloneProgram)
  },
  listRcloneRemotes() {
    return ipcRenderer.invoke(IpcChannel.rcloneRemotes)
  },
  hasWebdavPassword() {
    return ipcRenderer.invoke(IpcChannel.webdavHasPassword)
  },
  setWebdavPassword(password) {
    return ipcRenderer.invoke(IpcChannel.webdavSetPassword, password)
  },
  encryptSync(evenUnread) {
    return ipcRenderer.invoke(IpcChannel.encryptSync, evenUnread)
  },
  syncUnencrypted(evenUnread) {
    return ipcRenderer.invoke(IpcChannel.syncUnencrypted, evenUnread)
  },
  enterSyncCode(code) {
    return ipcRenderer.invoke(IpcChannel.enterSyncCode, code)
  },
  newSyncCode(evenUnread) {
    return ipcRenderer.invoke(IpcChannel.newSyncCode, evenUnread)
  },
  getSyncCode() {
    return ipcRenderer.invoke(IpcChannel.getSyncCode)
  },
  removeSyncDevice(id, evenUnread) {
    return ipcRenderer.invoke(IpcChannel.removeSyncDevice, id, evenUnread)
  },
  onSyncStatusChanged(listener) {
    const handler = (_event: IpcRendererEvent, status: SyncStatus): void => listener(status)
    ipcRenderer.on(IpcChannel.syncStatusChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.syncStatusChanged, handler)
    }
  },
  getBackupStatus() {
    return ipcRenderer.invoke(IpcChannel.backupStatus)
  },
  createBackup() {
    return ipcRenderer.invoke(IpcChannel.createBackup)
  },
  restoreBackup() {
    return ipcRenderer.invoke(IpcChannel.restoreBackup)
  },
  onBackupStatusChanged(listener) {
    const handler = (_event: IpcRendererEvent, status: BackupStatus): void => listener(status)
    ipcRenderer.on(IpcChannel.backupStatusChanged, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannel.backupStatusChanged, handler)
    }
  },
  log(level, part, message) {
    ipcRenderer.send(IpcChannel.log, level, part, message)
  },
  getLogInfo() {
    return ipcRenderer.invoke(IpcChannel.logInfo)
  },
  openLogFolder() {
    ipcRenderer.send(IpcChannel.openLogFolder)
  },
  deleteLog() {
    return ipcRenderer.invoke(IpcChannel.deleteLog)
  }
}

contextBridge.exposeInMainWorld('fraitube', bridge)
