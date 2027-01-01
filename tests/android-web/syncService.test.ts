import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { AppNative } from '../../packages/android-web/src/native'
import type { SettingsStore } from '../../packages/shell/src/main/settingsStore'
import { SyncSettingKey, type SyncStatus } from '../../packages/shell/src/shared/syncSettings'
import { cleanUp, computer, testFolder } from '../sync/helpers'

// The sync service loads hiddenCalls, which sets its answer hook on the page's window.
Object.assign(globalThis, { window: globalThis.window ?? {} })
const { createSyncService } = await import('../../packages/android-web/src/sync')

afterEach(cleanUp)

describe('createSyncService', () => {
  it('drops the message of the last sync as soon as a new one starts', async () => {
    const values = new Map<string, unknown>([
      [SyncSettingKey.mode, 'folder'],
      [SyncSettingKey.folder, ''],
      [SyncSettingKey.place, '']
    ])
    const settings = {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => {
        values.set(key, value)
      }
    } as unknown as SettingsStore
    const announced: SyncStatus[] = []
    const sync = createSyncService({
      native: { getSyncCode: () => '' } as unknown as AppNative,
      storage: computer(testFolder('service')).storage,
      settings,
      tables: ['items'],
      deviceName: 'Phone',
      pickerOpen: () => false,
      announceStatus: (status) => {
        announced.push(status)
      },
      announceChanges: () => undefined
    })

    expect((await sync.run()).lastError).toBe('Choose a sync folder')
    announced.length = 0
    await sync.run()
    expect(announced[0]).toMatchObject({ running: true, lastError: undefined })
  })

  it('sends nothing next to an encrypted file that Android lists but could not fetch', async () => {
    const other = '00000000-0000-4000-8000-000000000001'
    const values = new Map<string, unknown>([
      [SyncSettingKey.mode, 'folder'],
      [SyncSettingKey.folder, 'Sync'],
      [SyncSettingKey.place, 'folder Sync'],
      [SyncSettingKey.encryption, 'off']
    ])
    const directions: string[] = []
    let listed: Record<string, string[]> = { [other]: ['000000000000001-0000.ftsync'] }
    const storage = computer(testFolder('service-listed')).storage
    storage.records('items').put('secret', 1)
    const page = globalThis.window as unknown as { fraitubeNativeResult: (callId: string, ok: boolean, value: string) => void }
    const native = {
      getSyncCode: () => '',
      syncTransfer(callId: string, direction: string) {
        directions.push(direction)
        setTimeout(() => page.fraitubeNativeResult(callId, true, direction === 'pull' ? JSON.stringify(listed) : ''))
      }
    } as unknown as AppNative
    const sync = createSyncService({
      native,
      storage,
      settings: {
        get: (key: string) => values.get(key),
        set: (key: string, value: unknown) => {
          values.set(key, value)
        }
      } as unknown as SettingsStore,
      tables: ['items'],
      deviceName: 'Phone',
      pickerOpen: () => false,
      announceStatus: () => undefined,
      announceChanges: () => undefined
    })
    try {
      expect(await sync.run()).toMatchObject({ encryption: 'waiting', sent: 0 })
      expect(directions).toEqual(['pull'])
      // Without that file it would have been sent.
      values.set(SyncSettingKey.encryption, 'off')
      listed = {}
      expect(await sync.run()).toMatchObject({ encryption: 'off', sent: 1 })
      expect(directions).toEqual(['pull', 'pull', 'push'])
    } finally {
      rmSync('FraiTube', { recursive: true, force: true })
    }
  })
})
