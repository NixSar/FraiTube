import { rm } from 'node:fs/promises'
import { hostname } from 'node:os'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import type { Storage } from '@fraitube/storage'
import {
  createSyncEngine,
  findRclone,
  isComputerId,
  isRcloneProgram,
  listRemotes,
  resetSyncState,
  syncWithFolder,
  syncWithRclone,
  syncWithWebdav,
  type SyncResult,
  type SyncRunOptions
} from '@fraitube/sync'
import { IpcChannel } from '../shared/bridge'
import type { LogWriter } from '../shared/log'
import { syncOutcome } from '../shared/logTexts'
import { isSyncMode, MAX_SYNC_PATH_LENGTH, MAX_WEBDAV_TEXT_LENGTH, syncPlace, SyncSettingKey, type RcloneRemotes, type SyncMode } from '../shared/syncSettings'
import type { WebdavPasswordStore } from './webdavPassword'
import { fromAppWindow } from './appWindow'
import type { SettingsStore } from './settingsStore'
import { changeChannels, changedPlaylists } from './syncChanges'
import { createSyncRunner, type SyncCodeStore } from './syncRunner'
import { afterSearch, syncBeforeQuit } from './syncTiming'
import { diskWait } from './waitForDisk'

/** How often the timer checks whether a sync is due. */
const CHECK_MS = 60_000

export interface SyncServiceOptions {
  storage: Storage
  settings: SettingsStore
  /** The record tables that sync. */
  tables: readonly string[]
  /** A local folder that mirrors the rclone remote or the WebDAV server. */
  stagingFolder: string
  /** Where the WebDAV password is kept, encrypted and outside the database. */
  webdavPassword: WebdavPasswordStore
  /** Where the sync code is kept, encrypted and outside the database. */
  syncCode: SyncCodeStore
  /** Removes the playlist videos a merge left without their playlist. */
  tidyPlaylists: () => void
  /** The verbose log, which is told how each sync ended. */
  log?: LogWriter
  now?: () => number
}

function sendToWindows(channel: string, ...args: unknown[]): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, ...args)
  }
}

export interface SyncService {
  /** One last sync before the app quits, or joins the one running; done at once while sync is off, and after 30 seconds at most. */
  syncBeforeQuit(): Promise<void>
}

export function registerSyncHandlers(options: SyncServiceOptions): SyncService {
  const { settings, storage } = options
  const now = options.now ?? Date.now
  const engine = createSyncEngine({ storage, tables: options.tables, now, waitForDisk: diskWait(storage.db) })
  function currentMode(): SyncMode {
    const mode = settings.get(SyncSettingKey.mode)
    return isSyncMode(mode) ? mode : 'off'
  }

  /** Tells every window what the merge changed. */
  function announce(changed: SyncResult['changedKeys'], allRead: boolean): void {
    for (const key of changed['settings'] ?? []) {
      try {
        sendToWindows(IpcChannel.settingChanged, key, settings.get(key))
      } catch {
        // A setting of a module this computer does not have.
      }
    }
    if (allRead && changedPlaylists(changed)) {
      options.tidyPlaylists()
    }
    for (const channel of changeChannels(changed)) {
      sendToWindows(channel)
    }
  }

  /**
   * A changed sync place holds nothing of this computer yet, so what was sent and read is forgotten
   * and the next run sends everything there. The first sync ever only notes the place.
   */
  async function noteSyncPlace(mode: SyncMode): Promise<void> {
    const place = syncPlace(mode, (key) => String(settings.get(key)))
    const last = String(settings.get(SyncSettingKey.place))
    if (place === '' || place === last) {
      return
    }
    if (last !== '') {
      resetSyncState(storage)
      await rm(options.stagingFolder, { recursive: true, force: true })
    }
    settings.set(SyncSettingKey.place, place)
  }

  async function syncOnce(runOptions: SyncRunOptions): Promise<SyncResult | undefined> {
    const mode = currentMode()
    await noteSyncPlace(mode)
    if (mode === 'folder') {
      return syncWithFolder(engine, String(settings.get(SyncSettingKey.folder)), runOptions)
    }
    if (mode === 'rclone') {
      return syncWithRclone(engine, {
        program: String(settings.get(SyncSettingKey.rcloneProgram)),
        remoteName: String(settings.get(SyncSettingKey.rcloneRemote)),
        staging: options.stagingFolder,
        computerId: storage.computerId
      }, runOptions)
    }
    if (mode === 'webdav') {
      const address = String(settings.get(SyncSettingKey.webdavAddress))
      const user = String(settings.get(SyncSettingKey.webdavUser))
      if (address === '') {
        throw new Error('Enter the WebDAV address')
      }
      // A user name without the password saved for this very address is not sent anywhere.
      const password = await options.webdavPassword.forAddress(address)
      if (password === undefined && user !== '') {
        throw new Error('Enter the WebDAV password for this address')
      }
      return syncWithWebdav(engine, { address, user, password: password ?? '', staging: options.stagingFolder, computerId: storage.computerId }, runOptions)
    }
    return undefined
  }

  const runner = createSyncRunner({
    settings,
    codeStore: options.syncCode,
    deviceName: hostname(),
    isOn: () => currentMode() !== 'off',
    sync: syncOnce,
    announceStatus(status) {
      if (!status.running) {
        options.log?.write(status.lastError ? 'warn' : 'info', 'sync', syncOutcome(status))
      }
      sendToWindows(IpcChannel.syncStatusChanged, status)
    },
    announceChanges: announce,
    now
  })

  /** Answers a request about the sync code or the devices, which only the app's own windows may make. */
  function handle(channel: string, answer: (first: unknown, second: unknown) => unknown): void {
    ipcMain.handle(channel, (event, first: unknown, second: unknown) => {
      if (!fromAppWindow(event)) {
        throw new Error('Request refused')
      }
      return answer(first, second)
    })
  }

  handle(IpcChannel.encryptSync, (evenUnread) => runner.turnOn(evenUnread === true))
  handle(IpcChannel.syncUnencrypted, (evenUnread) => runner.turnOff(evenUnread === true))
  handle(IpcChannel.enterSyncCode, (text) => runner.enterCode(text))
  handle(IpcChannel.newSyncCode, (evenUnread) => runner.newCode(evenUnread === true))
  handle(IpcChannel.getSyncCode, () => runner.code())
  handle(IpcChannel.removeSyncDevice, (id, evenUnread) => {
    if (!isComputerId(id)) {
      throw new Error('Request refused')
    }
    return runner.removeDevice(id, evenUnread === true)
  })

  ipcMain.handle(IpcChannel.syncStatus, (event) => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    return runner.status()
  })

  ipcMain.handle(IpcChannel.syncNow, (event) => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    return runner.run()
  })

  ipcMain.handle(IpcChannel.chooseSyncFolder, async (event): Promise<string | undefined> => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    const window = BrowserWindow.fromWebContents(event.sender)
    const dialogOptions: Electron.OpenDialogOptions = { title: 'Choose the sync folder', properties: ['openDirectory', 'createDirectory'] }
    const choice = window ? await dialog.showOpenDialog(window, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
    const folder = choice.filePaths[0]
    if (choice.canceled || !folder) {
      return undefined
    }
    if (folder.length > MAX_SYNC_PATH_LENGTH) {
      throw new Error('The folder path is too long')
    }
    sendToWindows(IpcChannel.settingChanged, SyncSettingKey.folder, settings.set(SyncSettingKey.folder, folder))
    return folder
  })

  ipcMain.handle(IpcChannel.chooseRcloneProgram, async (event): Promise<string | undefined> => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    const window = BrowserWindow.fromWebContents(event.sender)
    const dialogOptions: Electron.OpenDialogOptions = {
      title: 'Choose the rclone executable',
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'rclone', extensions: ['exe'] }] : []
    }
    const choice = window ? await dialog.showOpenDialog(window, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
    const file = choice.filePaths[0]
    if (choice.canceled || !file) {
      return undefined
    }
    if (!isRcloneProgram(file)) {
      throw new Error('That is not a usable rclone path')
    }
    sendToWindows(IpcChannel.settingChanged, SyncSettingKey.rcloneProgram, settings.set(SyncSettingKey.rcloneProgram, file))
    return file
  })

  ipcMain.handle(IpcChannel.rcloneRemotes, async (event): Promise<RcloneRemotes> => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    try {
      return { remotes: await listRemotes(String(settings.get(SyncSettingKey.rcloneProgram))) }
    } catch (error) {
      return { remotes: [], error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(IpcChannel.webdavHasPassword, async (event): Promise<boolean> => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    return await options.webdavPassword.forAddress(String(settings.get(SyncSettingKey.webdavAddress))) !== undefined
  })

  ipcMain.handle(IpcChannel.webdavSetPassword, async (event, password: unknown): Promise<void> => {
    if (!fromAppWindow(event) || typeof password !== 'string' || password.length > MAX_WEBDAV_TEXT_LENGTH) {
      throw new Error('Request refused')
    }
    // The password is saved for the address set now; a later change of address needs it again.
    await options.webdavPassword.set(String(settings.get(SyncSettingKey.webdavAddress)), password)
  })

  // When no rclone executable is set yet and rclone is on the PATH, its full path is filled in.
  const detected = settings.get(SyncSettingKey.rcloneProgram) === ''
    ? findRclone(process.env['PATH'], process.platform)
    : Promise.resolve(undefined)
  const searched = detected.then((file) => {
    if (file && settings.get(SyncSettingKey.rcloneProgram) === '' && file.length <= MAX_SYNC_PATH_LENGTH) {
      sendToWindows(IpcChannel.settingChanged, SyncSettingKey.rcloneProgram, settings.set(SyncSettingKey.rcloneProgram, file))
    }
  })

  // A sync on start, once the search for rclone is done, then whenever the chosen interval has passed.
  void afterSearch(searched, () => {
    if (runner.isDue()) {
      void runner.run()
    }
  })
  setInterval(() => {
    if (runner.isDue()) {
      void runner.run()
    }
  }, CHECK_MS)

  return {
    syncBeforeQuit() {
      return syncBeforeQuit(currentMode() !== 'off', runner.run)
    }
  }
}
