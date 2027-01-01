import type { Storage } from '@fraitube/storage'
import { createSyncEngine, resetSyncState, type SyncRunOptions } from '../../sync/src/engine'
import { SYNC_ROOT_FOLDER } from '../../sync/src/format'
import type { SyncResult } from '../../sync/src/types'
import type { SettingsStore } from '../../shell/src/main/settingsStore'
import { createSyncRunner, type SyncRunner } from '../../shell/src/main/syncRunner'
import { syncPlace, SyncSettingKey, type SyncStatus } from '../../shell/src/shared/syncSettings'
import { awaitNative } from './hiddenCalls'
import type { AppNative } from './native'

/** How often the timer checks whether a sync is due. */
const CHECK_MS = 60_000

export interface SyncServiceOptions {
  native: AppNative
  storage: Storage
  settings: SettingsStore
  /** The record tables that sync. */
  tables: readonly string[]
  /** What the user's other devices call this phone. */
  deviceName: string
  /** True while one of Android's pickers, opened by the app, covers the page. */
  pickerOpen(): boolean
  /** Tells the pages that the sync status changed. */
  announceStatus(status: SyncStatus): void
  /** Tells the pages what a merge changed: the changed keys of each table, and whether all files could be read. */
  announceChanges(changedKeys: SyncResult['changedKeys'], allRead: boolean): void
  now?: () => number
}

export interface SyncService extends SyncRunner {
  /** Starts the timing: a sync on start, at the chosen interval, and whenever the app is left. */
  start(): void
}

/**
 * Sync on the phone, with the desktop's sync engine. The engine works in the app's private sync
 * folder; before it runs the other computers' files are copied in from the picked folder or the WebDAV
 * server, and afterwards this phone's files are copied out.
 */
export function createSyncService(options: SyncServiceOptions): SyncService {
  const { native, settings, storage } = options
  const now = options.now ?? Date.now
  const engine = createSyncEngine({ storage, tables: options.tables, now })

  function isOn(): boolean {
    const mode = settings.get(SyncSettingKey.mode)
    return mode === 'folder' || mode === 'webdav'
  }

  function transfer(direction: 'pull' | 'push' | 'delete', details: object): Promise<string> {
    return awaitNative((callId) => native.syncTransfer(callId, direction, JSON.stringify(details)))
  }

  async function syncOnce(runOptions: SyncRunOptions): Promise<SyncResult | undefined> {
    const mode = settings.get(SyncSettingKey.mode)
    if (mode !== 'folder' && mode !== 'webdav') {
      return undefined
    }
    if (mode === 'folder' && settings.get(SyncSettingKey.folder) === '') {
      throw new Error('Choose a sync folder')
    }
    const address = String(settings.get(SyncSettingKey.webdavAddress))
    if (mode === 'webdav' && address === '') {
      throw new Error('Enter the WebDAV address')
    }
    const details = { mode, computerId: storage.computerId, address, user: String(settings.get(SyncSettingKey.webdavUser)) }

    // A changed sync place holds nothing of this phone yet, so what was sent and read is forgotten,
    // the private sync folder is emptied, and this run sends everything there. The first sync ever
    // only notes the place.
    const place = syncPlace(mode, (key) => String(settings.get(key)))
    const last = String(settings.get(SyncSettingKey.place))
    if (place !== last) {
      if (last !== '') {
        resetSyncState(storage)
        const cleared = JSON.parse(native.syncFile('clear', '', '')) as { error?: string }
        if (cleared.error !== undefined) {
          throw new Error(cleared.error)
        }
      }
      settings.set(SyncSettingKey.place, place)
    }

    const listed = JSON.parse(await transfer('pull', details)) as Record<string, string[]>
    const result = await engine.run(SYNC_ROOT_FOLDER, { ...runOptions, listed: new Map(Object.entries(listed)) })
    if (result.stopped || runOptions.lookOnly) {
      return result
    }
    if (!result.deleteOnly) {
      await transfer('push', details)
    }
    if (Object.keys(result.toDelete).length > 0) {
      // Only now, when what this phone took over has arrived.
      await transfer('delete', { ...details, files: result.toDelete })
    }
    return result
  }

  const runner = createSyncRunner({
    settings,
    codeStore: {
      get: async () => native.getSyncCode() || undefined,
      async set(code) {
        const failure = native.setSyncCode(code)
        if (failure) {
          throw new Error(failure)
        }
      }
    },
    deviceName: options.deviceName,
    isOn,
    sync: syncOnce,
    announceStatus: options.announceStatus,
    announceChanges: options.announceChanges,
    now
  })

  return {
    ...runner,
    start() {
      if (runner.isDue()) {
        void runner.run()
      }
      setInterval(() => {
        if (runner.isDue()) {
          void runner.run()
        }
      }, CHECK_MS)
      // Leaving the app sends the changes made in it; Android may stop the app any time after.
      document.addEventListener('visibilitychange', () => {
        // A picker the app opened itself also hides the page; that is no leaving.
        if (document.visibilityState === 'hidden' && isOn() && !options.pickerOpen()) {
          void runner.run()
        }
      })
    }
  }
}
