import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, Menu, safeStorage, screen, shell, type BrowserWindowConstructorOptions, type Rectangle } from 'electron'
import type { WindowBounds } from '@fraitube/app-api/settings'
import { openStorage, syncedTables, type ModuleSchema, type Storage } from '@fraitube/storage'
import { syncSchema } from '@fraitube/sync'
import { IpcChannel, isAppPath } from '../shared/bridge'
import { DebugSettingKey } from '../shared/debugSettings'
import { staysOnPage } from '../shared/navigation'
import { allSettingDefinitions, feedMaxAgeMs, SettingKey, shortsShown } from '../shared/settings'
import { DESKTOP_SETUP, wayChoices, withWaySetup } from '../shared/waySettings'
import { fromAppWindow } from './appWindow'
import { registerBackupHandlers } from './backup'
import { createDesktopLog, logAppEvents, logIpcRequests, registerLogHandlers } from './log'
import { registerNetworkHandlers } from './net'
import { closePipWithoutAppWindows, registerPipHandlers } from './pip'
import { registerSettingsHandlers } from './settings'
import { createSettingsStore, settingsSchema, type SettingsStore } from './settingsStore'
import { createFeedService } from './feed'
import { createFeedCacheFile } from './feedCacheFile'
import { registerFavoritesHandlers } from './favorites'
import { createFavoritesStore, favoritesSchema } from './favoritesStore'
import { registerHistoryHandlers } from './history'
import { createHistoryStore, historySchema } from './historyStore'
import { registerPlaylistsHandlers } from './playlists'
import { createPlaylistsStore, playlistsSchema } from './playlistsStore'
import { registerSearchHistoryHandlers } from './searchHistory'
import { createSearchHistoryStore, searchHistorySchema } from './searchHistoryStore'
import { registerSponsorBlockHandlers } from './sponsorBlock'
import { announceFeedProgress, registerSubscriptionHandlers } from './subscriptions'
import { registerSyncHandlers, type SyncService } from './sync'
import { createSubscriptionsStore, subscriptionsSchema } from './subscriptionsStore'
import { registerUpdateHandlers } from './updates'
import { withoutAppName } from './userAgent'
import { createSyncCodeStore } from './syncCode'
import { createWebdavPasswordStore, type SystemEncryption } from './webdavPassword'
import { DEFAULT_WINDOW_SIZE, fitWindowSize, MIN_WINDOW_SIZE } from './windowSize'
import appIcon from '../../build/icon.png?asset'

// The name sets the user data folder, where this computer's database lives.
app.setName('FraiTube')

// One FraiTube process runs at a time, since every process uses the same data folder. Starting the
// app again while it runs quits the new process and opens a new window in the running one.
const isOnlyProcess = app.requestSingleInstanceLock()
if (!isOnlyProcess) {
  app.quit()
}

// The verbose log writes nothing until Verbose logging is found turned on, once the settings are read.
const logFolder = join(app.getPath('userData'), 'logs')
const log = createDesktopLog(logFolder)
logIpcRequests(log)
logAppEvents(log)

/** Tables of every installed module, as numbered upgrade steps. */
const schemas: ModuleSchema[] = [settingsSchema, subscriptionsSchema, historySchema, favoritesSchema, playlistsSchema, searchHistorySchema, syncSchema]
let storage: Storage | undefined
let settings: SettingsStore | undefined
let sync: SyncService | undefined
/** True once the sync before quitting has run, so the next quit goes ahead. */
let syncedBeforeQuit = false

app.userAgentFallback = withoutAppName(app.userAgentFallback)

// Chromium draws a video only at about its own frame rate, which skips frames whenever the two drift apart.
app.commandLine.appendSwitch('disable-features', 'OnBeginFrameThrottleVideo')

/** Smallest part of a window, in pixels, that must be on a screen for a saved position to be reused. */
const MIN_VISIBLE = 100

function isOnScreen(bounds: Rectangle): boolean {
  return screen.getAllDisplays().some(({ workArea }) => {
    const width = Math.min(bounds.x + bounds.width, workArea.x + workArea.width) - Math.max(bounds.x, workArea.x)
    const height = Math.min(bounds.y + bounds.height, workArea.y + workArea.height) - Math.max(bounds.y, workArea.y)
    return width >= MIN_VISIBLE && height >= MIN_VISIBLE
  })
}

/**
 * The saved size for every window, kept within the minimum and the screen, and the saved position
 * for the first one when it is still on a screen.
 */
function initialBounds(): { bounds: Partial<Rectangle>; maximized: boolean } {
  const saved = settings?.get(SettingKey.windowBounds) as WindowBounds | undefined
  if (!saved) {
    return { bounds: fitWindowSize(DEFAULT_WINDOW_SIZE, screen.getPrimaryDisplay().workAreaSize), maximized: false }
  }
  let workArea = screen.getPrimaryDisplay().workArea
  let position: { x: number; y: number } | undefined
  if (BrowserWindow.getAllWindows().length === 0 && saved.x !== undefined && saved.y !== undefined) {
    const rectangle = { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
    if (isOnScreen(rectangle)) {
      position = { x: saved.x, y: saved.y }
      workArea = screen.getDisplayMatching(rectangle).workArea
    }
  }
  return { bounds: { ...fitWindowSize(saved, workArea), ...position }, maximized: saved.maximized }
}

/** Shows an in-app path, for example "/subscriptions", in an app window. */
function loadAppPath(window: BrowserWindow, path: string): void {
  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl) {
    void window.loadURL(`${devServerUrl}#${path}`)
  } else {
    void window.loadFile(join(__dirname, '..', 'renderer', 'index.html'), { hash: path })
  }
}

/** A window that shows the app at the path, with the app's icon, bridge and rules for links. */
function makeAppWindow(path: string, options: BrowserWindowConstructorOptions): BrowserWindow {
  const window = new BrowserWindow({
    ...options,
    icon: appIcon,
    show: false,
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // A hidden window's video still plays, so its player's timers must keep their pace.
      backgroundThrottling: false
    }
  })

  // Links to outside sites open in the system browser, never inside the app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // The window only ever shows the app's own page, never a file dropped on it or another address.
  window.webContents.on('will-navigate', (event, url) => {
    if (!staysOnPage(url, window.webContents.getURL())) {
      event.preventDefault()
    }
  })

  loadAppPath(window, path)
  return window
}

function createWindow(path = '/'): BrowserWindow {
  const { bounds, maximized } = initialBounds()
  const window = makeAppWindow(path, {
    ...bounds,
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height
  })

  window.once('ready-to-show', () => {
    if (maximized) {
      window.maximize()
    }
    window.show()
  })

  // The window that closes last leaves its size and position for the next start.
  window.on('close', () => {
    const { x, y, width, height } = window.getNormalBounds()
    settings?.set(SettingKey.windowBounds, { x, y, width, height, maximized: window.isMaximized() })
  })
  window.on('closed', closePipWithoutAppWindows)

  return window
}

/** The PiP window shows without taking the focus from the app window. */
function createPipWindow(path: string, options: BrowserWindowConstructorOptions): BrowserWindow {
  const window = makeAppWindow(path, options)
  window.once('ready-to-show', () => {
    window.showInactive()
  })
  return window
}

app.on('second-instance', () => {
  createWindow()
})

ipcMain.on(IpcChannel.openWindow, (_event, path: unknown) => {
  if (isAppPath(path)) {
    createWindow(path)
  }
})

// For the About page: the version and the data folder, which only opens in the file manager.
ipcMain.handle(IpcChannel.appInfo, (event) => {
  if (!fromAppWindow(event)) {
    throw new Error('Request refused')
  }
  return { version: app.getVersion(), dataFolder: app.getPath('userData') }
})

ipcMain.on(IpcChannel.openDataFolder, (event) => {
  if (fromAppWindow(event)) {
    void shell.openPath(app.getPath('userData'))
  }
})

void app.whenReady().then(() => {
  if (!isOnlyProcess) {
    return
  }
  Menu.setApplicationMenu(null)
  const databaseFile = join(app.getPath('userData'), 'fraitube.db')
  storage = openStorage(databaseFile, schemas)
  settings = createSettingsStore(storage, withWaySetup(allSettingDefinitions(), DESKTOP_SETUP))
  log.setEnabled(settings.get(DebugSettingKey.verboseLogging) === true)
  registerSettingsHandlers(settings, (key, value) => {
    if (key === DebugSettingKey.verboseLogging) {
      log.setEnabled(value === true)
    }
  })
  registerLogHandlers(log, logFolder)
  const youtube = registerNetworkHandlers(app.userAgentFallback, log, wayChoices((key) => settings?.get(key), DESKTOP_SETUP))
  const feed = createFeedService(async (url) => {
    const response = await youtube.fetch(url)
    return { status: response.status, text: response.status === 200 ? await response.text() : '' }
  }, Date.now, announceFeedProgress, createFeedCacheFile(join(app.getPath('userData'), 'feed-cache.json')), () => feedMaxAgeMs(settings?.get(SettingKey.feedRefresh)),
  () => shortsShown(settings?.get(SettingKey.showShorts)))
  registerSubscriptionHandlers(createSubscriptionsStore(storage), feed, youtube.getChannelIcon)
  registerHistoryHandlers(createHistoryStore(storage))
  registerFavoritesHandlers(createFavoritesStore(storage))
  const playlists = createPlaylistsStore(storage)
  registerPlaylistsHandlers(playlists)
  registerSearchHistoryHandlers(createSearchHistoryStore(storage), settings)
  registerSponsorBlockHandlers(settings, app.userAgentFallback)
  registerPipHandlers({ create: createPipWindow, load: loadAppPath, openAppWindow: createWindow })
  const updates = registerUpdateHandlers(settings)
  createWindow()
  updates.checkOnStart()
  const encryption: SystemEncryption = {
    // On Linux without a keyring Electron would only disguise the text, which is no encryption.
    isAvailable: () => safeStorage.isEncryptionAvailable() &&
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
    encrypt: (text) => safeStorage.encryptString(text),
    decrypt: (data) => safeStorage.decryptString(data)
  }
  sync = registerSyncHandlers({
    storage,
    settings,
    tables: syncedTables(schemas),
    tidyPlaylists: () => playlists.tidy(),
    log,
    stagingFolder: join(app.getPath('userData'), 'sync-staging'),
    webdavPassword: createWebdavPasswordStore(join(app.getPath('userData'), 'webdav-password.bin'), encryption),
    syncCode: createSyncCodeStore(join(app.getPath('userData'), 'sync-code.bin'), encryption)
  })
  registerBackupHandlers({
    storage,
    schemas,
    databaseFile,
    closeStorage
  })
})

function closeStorage(): void {
  settings = undefined
  storage?.close()
  storage = undefined
}

// Quitting waits for one last sync, so this computer's latest changes reach the others. The app
// quits when its last window closes, so the last video position is saved by then.
app.on('before-quit', (event) => {
  if (syncedBeforeQuit || !sync) {
    return
  }
  event.preventDefault()
  syncedBeforeQuit = true
  void sync.syncBeforeQuit().then(() => {
    app.quit()
  })
})

app.on('will-quit', closeStorage)

app.on('window-all-closed', () => {
  app.quit()
})
