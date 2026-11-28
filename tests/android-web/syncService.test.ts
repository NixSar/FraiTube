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
      native: {} as AppNative,
      storage: computer(testFolder('service')).storage,
      settings,
      tables: ['items'],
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
})
