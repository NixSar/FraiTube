import { BrowserWindow, ipcMain } from 'electron'
import type { SettingValue } from '@fraitube/app-api/settings'
import { IpcChannel } from '../shared/bridge'
import { fromAppWindow } from './appWindow'
import type { SettingsStore } from './settingsStore'

/** `onSaved` hears of every setting a page saved, after the windows were told. */
export function registerSettingsHandlers(store: SettingsStore, onSaved?: (key: string, value: SettingValue) => void): void {
  ipcMain.handle(IpcChannel.getSettings, (event) => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    return store.getAll()
  })

  ipcMain.handle(IpcChannel.setSetting, (event, key: unknown, value: unknown) => {
    if (!fromAppWindow(event) || typeof key !== 'string') {
      throw new Error('Request refused')
    }
    const saved = store.set(key, value)
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(IpcChannel.settingChanged, key, saved)
    }
    onSaved?.(key, saved)
  })
}
