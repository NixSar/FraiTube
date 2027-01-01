import type { SettingValue } from '@fraitube/app-api/settings'
import { hashPrefix, isServerUrl, parseSegments, segmentsUrl, SKIPPABLE_CATEGORIES } from '@fraitube/sponsorblock'
import type { Category } from '@fraitube/sponsorblock/types'
import { openStorage, syncedTables, type ModuleSchema } from '@fraitube/storage'
import { isChannel, isChannelId, parseSubscriptionsFile } from '@fraitube/subscriptions'
import { createYoutube, type PoTokenRequest } from '@fraitube/youtube'
import { isPlaylistId, isVideoId } from '@fraitube/youtube/ids'
import { VISION_USER_AGENT } from '@fraitube/youtube/visionPro'
import { createIconFiller } from '../../shell/src/main/channelIcons'
import { createFavoritesStore, favoritesSchema } from '../../shell/src/main/favoritesStore'
import { createFeedService, readSavedFeed } from '../../shell/src/main/feed'
import { historyFileFormat, NEWPIPE_HISTORY_SQL, NEWPIPE_YOUTUBE_SERVICE, newPipeEntries, parseFreeTubeHistory } from '../../shell/src/main/historyFiles'
import { createHistoryStore, historySchema } from '../../shell/src/main/historyStore'
import { createPlaybackCache } from '../../shell/src/main/playbackCache'
import { playlistRequests } from '../../shell/src/main/playlistRequests'
import { createPlaylistsStore, playlistsSchema } from '../../shell/src/main/playlistsStore'
import { createSearchHistoryStore, searchHistorySchema } from '../../shell/src/main/searchHistoryStore'
import { createSettingsStore, settingsSchema } from '../../shell/src/main/settingsStore'
import { createSubscriptionsStore, subscriptionsSchema } from '../../shell/src/main/subscriptionsStore'
import {
  isAppPath,
  isChannelVideosRequest,
  isPlaylistRequest,
  isCommentsRequest,
  isProxyRequest,
  isReloadToken,
  isSearchRequest,
  isSuggestionText,
  isTrackId,
  type FeedProgress,
  type FraiTubeBridge
} from '../../shell/src/shared/bridge'
import { DebugSettingKey } from '../../shell/src/shared/debugSettings'
import { isHistorySeconds, isHistoryVideo } from '../../shell/src/shared/history'
import { isLogEntry, LOG_FILE, logCalls, logged, loggingFetch } from '../../shell/src/shared/log'
import { playbackOutcome, syncOutcome } from '../../shell/src/shared/logTexts'
import { isSearchQuery, SearchHistorySettingKey, searchesKept } from '../../shell/src/shared/searchHistory'
import { allSettingDefinitions, feedMaxAgeMs, SettingKey, shortsShown } from '../../shell/src/shared/settings'
import { categoryModes, SponsorBlockSettingKey } from '../../shell/src/shared/sponsorBlockSettings'
import { CHANGED_SYNC_PLACE, MAX_WEBDAV_TEXT_LENGTH, SyncSettingKey, type SyncStatus } from '../../shell/src/shared/syncSettings'
import type { DownloadState, UpdateState } from '../../shell/src/shared/updates'
import { PHONE_SETUP, wayChoices, withWaySetup } from '../../shell/src/shared/waySettings'
import { syncSchema } from '../../sync/src/engine'
import type { BackupStatus } from '../../shell/src/shared/backupSettings'
import { PlayerSettingKey } from '../../shell/src/shared/playerSettings'
import { noteVideoTitle } from './android'
import { createBackupService } from './backup'
import { awaitNative, awaitPicker, pickerOpen, runHidden } from './hiddenCalls'
import { createPhoneLog } from './log'
import { createNativeFetch, type HiddenSite } from './native'
import { createMobilePlayback } from './playback'
import { createSyncService } from './sync'
import { createUpdateService, phoneSettingKey } from './updates'

/** Tables of every module the Android app has, as numbered upgrade steps. */
const schemas: ModuleSchema[] = [settingsSchema, subscriptionsSchema, historySchema, favoritesSchema, playlistsSchema, searchHistorySchema, syncSchema]

/** Longest time one SponsorBlock request may take. */
const SPONSOR_TIMEOUT_MS = 10_000

/** How long after the app opens the update check on start runs. */
const START_CHECK_DELAY_MS = 5000

/** A listener registration that never calls back, for events the Android app does not send. */
function never(): () => void {
  return () => undefined
}

function refuse(): never {
  throw new Error('Request refused')
}

/** The listeners of one event, and a way to call them all. */
function createEvent<Arguments extends unknown[]>(): { listen(listener: (...values: Arguments) => void): () => void; announce(...values: Arguments): void } {
  const listeners = new Set<(...values: Arguments) => void>()
  return {
    listen(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    announce(...values) {
      for (const listener of listeners) {
        listener(...values)
      }
    }
  }
}

/**
 * The bridge the screens talk to, for the Android app. Search, videos, settings, subscriptions, New
 * videos, history, favorites, past searches and SponsorBlock work as on the desktop, with the same
 * code over the phone's database. What the Android app does not have answers as empty.
 */
export function createBridge(): FraiTubeBridge {
  const native = window.FraiTubeNative
  const userAgent = native.userAgent()

  // The verbose log writes nothing until Verbose logging is found turned on, once the settings are read.
  const log = createPhoneLog(native)

  const storage = openStorage('fraitube.db', schemas)
  const settings = createSettingsStore(storage, withWaySetup(allSettingDefinitions(), PHONE_SETUP))
  log.setEnabled(settings.get(DebugSettingKey.verboseLogging) === true)
  const choices = wayChoices((key) => settings.get(key), PHONE_SETUP)

  // The desktop site is asked with the headers of a browser on a computer.
  const youtubeFetch = loggingFetch(createNativeFetch(native, '/_net/'), log, 'net-desktop')
  // The mobile site is visited as Chrome on this phone visits it.
  const mobile = createMobilePlayback(native, (fetcher) => loggingFetch(fetcher, log, 'net-mobile'))

  const visionFetch = loggingFetch(
    createNativeFetch(
      { request: (details, body) => native.visionRequest(details, body) },
      '/_vision/',
      (_url, headers) => ({ 'accept-language': 'en-US,en', ...headers })
    ),
    log,
    'net-vision'
  )

  /** Makes playback tokens in the hidden page of a site. */
  const mintFor = (site: HiddenSite) => (request: PoTokenRequest) =>
    logged(log, 'token', 'Playback token', () => runHidden('token', JSON.stringify(request), site))

  const youtube = createYoutube({
    ...choices,
    log: (message) => log.write('info', 'youtube', message),
    connections: {
      desktop: { userAgent, fetch: youtubeFetch, mintPoToken: mintFor('desktop') },
      mobile: {
        userAgent,
        fetch: mobile.fetch,
        visits: mobile,
        mintPoToken: mintFor('mobile')
      },
      vision: { userAgent: VISION_USER_AGENT, fetch: visionFetch }
    }
  })
  const playbacks = createPlaybackCache((videoId, onDetails, streamRefused) =>
    logged(log, 'playback', `Playback data for ${videoId}`, () => youtube.getPlayback(videoId, onDetails, streamRefused), playbackOutcome),
  Date.now, choices.way)
  youtube.startSession()

  // SponsorBlock's server is reached through a route of its own, which only lists segments.
  const sponsorFetch = loggingFetch(createNativeFetch({ request: (details, body) => native.sponsorRequest(details, body) }, '/_sb/'), log, 'sponsorblock')

  const subscriptions = createSubscriptionsStore(storage)
  const history = createHistoryStore(storage)
  const favorites = createFavoritesStore(storage)
  const playlists = createPlaylistsStore(storage)
  const searches = createSearchHistoryStore(storage)

  const settingChanged = createEvent<[key: string, value: SettingValue]>()
  const subscriptionsChanged = createEvent<[]>()
  const historyChanged = createEvent<[]>()
  const historyPositionSaved = createEvent<[videoId: string, positionSeconds: number]>()
  const favoritesChanged = createEvent<[]>()
  const playlistsChanged = createEvent<[]>()
  const playlistAsks = playlistRequests(playlists, () => playlistsChanged.announce())
  const searchHistoryChanged = createEvent<[]>()
  const feedProgress = createEvent<[progress: FeedProgress]>()

  // The fetched feed is kept between starts in a file the Android side holds.
  const feed = createFeedService(
    async (url) => {
      const response = await youtubeFetch(url)
      return { status: response.status, text: response.status === 200 ? await response.text() : '' }
    },
    Date.now,
    feedProgress.announce,
    {
      load: () => readSavedFeed(native.readFeed()),
      save: (saved) => native.writeFeed(JSON.stringify(saved))
    },
    () => feedMaxAgeMs(settings.get(SettingKey.feedRefresh)),
    () => shortsShown(settings.get(SettingKey.showShorts))
  )

  const icons = createIconFiller({
    missing: () => subscriptions.missingAvatars(),
    fetchIcon: (channelId) => youtube.getChannelIcon(channelId),
    save: (channelId, avatar) => subscriptions.setAvatar(channelId, avatar),
    announce: subscriptionsChanged.announce
  })
  const fillIcons = (): void => {
    void icons.fill()
  }
  fillIcons()

  const searchesToKeep = (): number => searchesKept(settings.get(SearchHistorySettingKey.kept))

  /**
   * Asks for a file to import with Android's file picker. Gives its name and contents, or undefined
   * when none was chosen. A NewPipe history backup's contents are the rows the statement finds in it.
   */
  async function chooseFile(kind: 'subscriptions' | 'history' | 'backup', sql = '', values: unknown[] = []): Promise<{ name: string; contents: Response } | undefined> {
    const answer = await awaitPicker((callId) => native.chooseFile(callId, kind, sql, JSON.stringify(values)))
    if (!answer) {
      return undefined
    }
    const { name, id } = JSON.parse(answer) as { name: string; id: string }
    const response = await fetch(`/_file/${id}`)
    if (!response.ok) {
      throw new Error('The file could not be read')
    }
    return { name, contents: response }
  }

  const backupStatusChanged = createEvent<[status: BackupStatus]>()
  const backup = createBackupService({ native, storage, schemas, chooseFile, announce: backupStatusChanged.announce })

  const updateStateChanged = createEvent<[state: UpdateState]>()
  const updateDownloadChanged = createEvent<[download: DownloadState]>()
  let onUpdateProgress: (received: number) => void = () => undefined
  window.fraitubeUpdateProgress = (received) => onUpdateProgress(received)
  const updates = createUpdateService({
    version: native.version(),
    settings,
    // GitHub is reached through a route of its own, which reaches only FraiTube's releases.
    fetch: loggingFetch(createNativeFetch({ request: (details, body) => native.updateRequest(details, body) }, '/_up/'), log, 'updates'),
    confirm: async (title, message, yesLabel) => await awaitNative((callId) => native.confirm(callId, title, message, yesLabel)) === 'yes',
    async saveFile(file, onProgress) {
      onUpdateProgress = onProgress
      try {
        await awaitNative((callId) => native.downloadUpdate(callId, file.url, String(file.size), file.sha256))
      } finally {
        onUpdateProgress = () => undefined
      }
    },
    installFile: async () => {
      await awaitNative((callId) => native.installUpdate(callId))
    },
    notify: (version) => native.notifyUpdate(version),
    isVisible: () => document.visibilityState === 'visible',
    announceState: updateStateChanged.announce,
    announceDownload: updateDownloadChanged.announce
  })
  // Opened on the About page, by the update notification's tap, the check runs at once, so the page
  // shows the newer version.
  setTimeout(() => void updates.checkOnStart(), window.location.hash.startsWith('#/about') ? 0 : START_CHECK_DELAY_MS)

  const syncStatusChanged = createEvent<[status: SyncStatus]>()
  const sync = createSyncService({
    native,
    storage,
    settings,
    tables: syncedTables(schemas),
    deviceName: native.deviceName(),
    pickerOpen,
    announceStatus(status) {
      if (!status.running) {
        log.write(status.lastError ? 'warn' : 'info', 'sync', syncOutcome(status))
      }
      syncStatusChanged.announce(status)
    },
    announceChanges(changedKeys, allRead) {
      for (const key of changedKeys['settings'] ?? []) {
        // The setting about a second window stays off on a phone, whatever value syncs in, and the
        // phone's update check on start keeps its own value.
        if (key === PlayerSettingKey.pipOnLeave || key === SettingKey.checkUpdates) {
          continue
        }
        try {
          settingChanged.announce(key, settings.get(key))
        } catch {
          // A setting of a module this app does not have.
        }
      }
      if (changedKeys['subscriptions']) {
        feed.keepOnly(subscriptions.list())
        subscriptionsChanged.announce()
        fillIcons()
      }
      if (changedKeys['history']) {
        historyChanged.announce()
      }
      if (changedKeys['favorites']) {
        favoritesChanged.announce()
      }
      if (changedKeys['playlists'] || changedKeys['playlist_items']) {
        if (allRead) {
          playlists.tidy()
        }
        playlistsChanged.announce()
      }
      if (changedKeys['search_history']) {
        searchHistoryChanged.announce()
      }
    }
  })
  sync.start()

  const bridge: FraiTubeBridge = {
    phone: true,
    openWindow(path) {
      // The phone has one window, so the path opens in it.
      if (isAppPath(path)) {
        window.location.hash = path
      }
    },
    async fetch(request) {
      if (!isProxyRequest(request)) {
        refuse()
      }
      const response = await youtube.fetchStream(request.url, { method: request.method, headers: request.headers, body: request.body })
      return {
        status: response.status,
        statusText: response.statusText,
        headers: [...response.headers],
        body: new Uint8Array(await response.arrayBuffer())
      }
    },
    async getPlayback(videoId, fresh, streamRefused) {
      const playback = await (isVideoId(videoId) ? playbacks.get(videoId, fresh === true, streamRefused === true) : refuse())
      noteVideoTitle(playback.title)
      return playback
    },
    async getVideoDetails(videoId) {
      const found = await (isVideoId(videoId) ? playbacks.details(videoId) : refuse())
      noteVideoTitle(found.title)
      return found
    },
    refreshPoToken: async (videoId) => isVideoId(videoId) ? youtube.refreshPoToken(videoId) : refuse(),
    // Moving a video to a second window on leaving its page does not exist on a phone, so that
    // setting always reads as off here, whatever the synced value is. The update check on start
    // shows the phone's own value.
    getSettings: async () => ({
      ...settings.getAll(),
      [PlayerSettingKey.pipOnLeave]: false,
      [SettingKey.checkUpdates]: settings.get(SettingKey.checkUpdatesPhone)
    }),
    async setSetting(key, value) {
      if (typeof key !== 'string') {
        refuse()
      }
      if (key === PlayerSettingKey.pipOnLeave) {
        return
      }
      const saved = settings.set(phoneSettingKey(key), value)
      settingChanged.announce(key, saved)
      if (key === DebugSettingKey.verboseLogging) {
        log.setEnabled(saved === true)
      }
    },
    onSettingChanged: settingChanged.listen,
    search: async (request) => isSearchRequest(request)
      ? youtube.search({ query: request.query.trim(), filter: request.filter, continuation: request.continuation })
      : refuse(),
    getChannelVideos: async (request) => isChannelVideosRequest(request) && isChannelId(request.channelId)
      ? youtube.getChannelVideos({ channelId: request.channelId, query: request.query?.trim(), tab: request.tab, continuation: request.continuation })
      : refuse(),
    getPlaylist: async (request) => isPlaylistRequest(request) && isPlaylistId(request.playlistId)
      ? youtube.getPlaylist({ playlistId: request.playlistId, continuation: request.continuation })
      : refuse(),
    getSearchSuggestions: async (text) => isSuggestionText(text) ? youtube.getSearchSuggestions(text) : refuse(),
    getCaptions: async (videoId, trackId) => isVideoId(videoId) && isTrackId(trackId) ? youtube.getCaptions(videoId, trackId) : refuse(),
    getComments: async (request) => isCommentsRequest(request) && isVideoId(request.videoId)
      ? youtube.getComments({ videoId: request.videoId, sort: request.sort, continuation: request.continuation })
      : refuse(),
    reloadStreaming: async (videoId, reloadToken) => isVideoId(videoId) && isReloadToken(reloadToken)
      ? youtube.reloadStreaming(videoId, reloadToken)
      : refuse(),
    listSubscriptions: async () => subscriptions.list(),
    async subscribe(channel) {
      if (!isChannel(channel)) {
        refuse()
      }
      subscriptions.subscribe({ id: channel.id, name: channel.name, avatar: channel.avatar })
      subscriptionsChanged.announce()
      fillIcons()
    },
    async unsubscribe(channelId) {
      if (!isChannelId(channelId)) {
        refuse()
      }
      subscriptions.unsubscribe(channelId)
      feed.keepOnly(subscriptions.list())
      subscriptionsChanged.announce()
    },
    async clearSubscriptions() {
      subscriptions.clear()
      feed.keepOnly(subscriptions.list())
      subscriptionsChanged.announce()
    },
    async importSubscriptions() {
      const file = await chooseFile('subscriptions')
      if (!file) {
        return undefined
      }
      const { format, channels } = parseSubscriptionsFile(file.name, await file.contents.text())
      const summary = subscriptions.import(channels, format)
      subscriptionsChanged.announce()
      fillIcons()
      return summary
    },
    getFeed: async (refresh) => typeof refresh === 'boolean' ? feed.get(subscriptions.list(), refresh) : refuse(),
    onFeedProgress: feedProgress.listen,
    onSubscriptionsChanged: subscriptionsChanged.listen,
    listHistory: async () => history.list(),
    async recordHistory(video) {
      if (!isHistoryVideo(video)) {
        refuse()
      }
      const entry = history.record(video)
      historyChanged.announce()
      return entry
    },
    saveHistoryPosition(videoId, positionSeconds) {
      if (isVideoId(videoId) && isHistorySeconds(positionSeconds) && history.savePosition(videoId, positionSeconds)) {
        historyPositionSaved.announce(videoId, positionSeconds)
      }
    },
    async removeHistory(videoId) {
      if (!isVideoId(videoId)) {
        refuse()
      }
      history.remove(videoId)
      historyChanged.announce()
    },
    async markWatched(video) {
      if (!isHistoryVideo(video)) {
        refuse()
      }
      history.markWatched(video)
      historyChanged.announce()
    },
    async markUnwatched(videoId) {
      if (!isVideoId(videoId)) {
        refuse()
      }
      history.markUnwatched(videoId)
      historyChanged.announce()
    },
    async clearHistory() {
      history.clear()
      historyChanged.announce()
    },
    async importHistory() {
      const file = await chooseFile('history', NEWPIPE_HISTORY_SQL, [NEWPIPE_YOUTUBE_SERVICE])
      if (!file) {
        return undefined
      }
      const format = historyFileFormat(file.name)
      const contents = await file.contents.text()
      const entries = format === 'freetube'
        ? parseFreeTubeHistory(contents)
        : newPipeEntries(JSON.parse(contents) as Record<string, unknown>[])
      const summary = history.import(entries, format)
      historyChanged.announce()
      return summary
    },
    onHistoryChanged: historyChanged.listen,
    onHistoryPositionSaved: historyPositionSaved.listen,
    listFavorites: async () => favorites.list(),
    async addFavorite(video) {
      if (!isHistoryVideo(video)) {
        refuse()
      }
      favorites.add(video)
      favoritesChanged.announce()
    },
    async removeFavorite(videoId) {
      if (!isVideoId(videoId)) {
        refuse()
      }
      favorites.remove(videoId)
      favoritesChanged.announce()
    },
    onFavoritesChanged: favoritesChanged.listen,
    // The same checked requests the desktop's handlers run.
    listPlaylists: async () => playlistAsks.list(),
    createPlaylist: async (name) => playlistAsks.create(name),
    renamePlaylist: async (playlistId, name) => playlistAsks.rename(playlistId, name),
    removePlaylist: async (playlistId) => playlistAsks.remove(playlistId),
    savePlaylist: async (info) => playlistAsks.save(info),
    listPlaylistVideos: async (playlistId) => playlistAsks.videos(playlistId),
    addToPlaylist: async (playlistId, video) => playlistAsks.add(playlistId, video),
    removeFromPlaylist: async (playlistId, videoId) => playlistAsks.removeVideo(playlistId, videoId),
    movePlaylistVideo: async (playlistId, videoId, direction, hidden) => playlistAsks.move(playlistId, videoId, direction, hidden),
    onPlaylistsChanged: playlistsChanged.listen,
    listSearchHistory: async () => searches.list(searchesToKeep()),
    async addSearch(query) {
      if (!isSearchQuery(query)) {
        refuse()
      }
      // Searches are saved only while Remember searches is on.
      if (settings.get(SearchHistorySettingKey.remember) !== false) {
        searches.add(query, searchesToKeep())
        searchHistoryChanged.announce()
      }
    },
    async removeSearch(query) {
      if (!isSearchQuery(query)) {
        refuse()
      }
      searches.remove(query)
      searchHistoryChanged.announce()
    },
    async clearSearchHistory() {
      searches.clear()
      searchHistoryChanged.announce()
    },
    onSearchHistoryChanged: searchHistoryChanged.listen,
    getAppInfo: async () => ({ version: native.version(), dataFolder: '' }),
    openDataFolder: () => undefined,
    getUpdateState: async () => ({ state: updates.state(), download: updates.download() }),
    checkForUpdates: () => updates.check(),
    downloadUpdate: () => updates.startDownload(),
    installUpdate: () => updates.install(),
    onUpdateStateChanged: updateStateChanged.listen,
    onUpdateDownloadChanged: updateDownloadChanged.listen,
    async getSponsorSegments(videoId) {
      if (!isVideoId(videoId)) {
        refuse()
      }
      // Nothing is sent while SponsorBlock is off.
      if (settings.get(SponsorBlockSettingKey.enabled) !== true) {
        return []
      }
      const server = settings.get(SponsorBlockSettingKey.server)
      if (!isServerUrl(server)) {
        throw new Error('The SponsorBlock server address must be an https address')
      }
      const modes = categoryModes((key) => settings.get(key))
      const categories: Category[] = SKIPPABLE_CATEGORIES.map((category) => category.id).filter((id) => modes[id] !== 'off')
      categories.push('poi_highlight')

      const response = await sponsorFetch(segmentsUrl(server, await hashPrefix(videoId), categories), {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(SPONSOR_TIMEOUT_MS)
      })
      // The server answers 404 when no video with this hash prefix has segments.
      if (response.status === 404) {
        return []
      }
      if (!response.ok) {
        throw new Error(`SponsorBlock request failed with status ${response.status}`)
      }
      return parseSegments(await response.json(), videoId)
    },
    onPauseRequested: never,
    openPip: () => native.enterPictureInPicture(),
    closePip: () => undefined,
    pipBack: () => undefined,
    movePip: () => undefined,
    onPipReturned: never,
    takeOverPlayback: async () => undefined,
    onHandOverRequested: never,
    getSyncStatus: async () => sync.status(),
    syncNow: () => sync.run(),
    async chooseSyncFolder() {
      const name = await awaitPicker((callId) => native.chooseSyncFolder(callId))
      if (!name) {
        return undefined
      }
      settingChanged.announce(SyncSettingKey.folder, settings.set(SyncSettingKey.folder, name))
      // Two folders can share a name, so a newly picked folder always counts as a changed sync place.
      if (settings.get(SyncSettingKey.place) !== '') {
        settings.set(SyncSettingKey.place, CHANGED_SYNC_PLACE)
      }
      native.useSyncFolder()
      return name
    },
    // rclone exists only on the desktop.
    chooseRcloneProgram: async () => undefined,
    listRcloneRemotes: async () => ({ remotes: [] }),
    onSyncStatusChanged: syncStatusChanged.listen,
    encryptSync: (evenUnread) => sync.turnOn(evenUnread === true),
    syncUnencrypted: (evenUnread) => sync.turnOff(evenUnread === true),
    enterSyncCode: (code) => sync.enterCode(code),
    newSyncCode: (evenUnread) => sync.newCode(evenUnread === true),
    getSyncCode: () => sync.code(),
    removeSyncDevice: (id, evenUnread) => sync.removeDevice(id, evenUnread === true),
    hasWebdavPassword: async () => native.hasSyncPassword(String(settings.get(SyncSettingKey.webdavAddress))),
    async setWebdavPassword(password) {
      if (typeof password !== 'string' || password.length > MAX_WEBDAV_TEXT_LENGTH) {
        refuse()
      }
      // The password is saved for the address set now; a later change of address needs it again.
      const failure = native.setSyncPassword(String(settings.get(SyncSettingKey.webdavAddress)), password)
      if (failure) {
        throw new Error(failure)
      }
    },
    getBackupStatus: async () => backup.status(),
    createBackup: () => backup.create(),
    restoreBackup: () => backup.restore(),
    onBackupStatusChanged: backupStatusChanged.listen,
    log(level, part, message) {
      if (isLogEntry(level, part, message)) {
        log.write(level, part, message)
      }
    },
    getLogInfo: async () => ({ folder: '', file: LOG_FILE, bytes: log.bytes() }),
    async saveLog() {
      log.flush()
      const saved = await awaitPicker((callId) => native.saveLog(callId, log.copyName(new Date())))
      return saved || undefined
    },
    async deleteLog() {
      log.remove()
    }
  }

  // Every call a page makes is written to the verbose log while it is on; the calls that would only
  // repeat what is written elsewhere, or carry a secret, are left out or written without their values.
  return logCalls(bridge, log, 'call', {
    silent: ['fetch', 'log', 'getLogInfo', 'deleteLog', 'getSettings', 'saveHistoryPosition'],
    firstOnly: ['setSetting'],
    secret: ['setWebdavPassword', 'enterSyncCode']
  })
}
