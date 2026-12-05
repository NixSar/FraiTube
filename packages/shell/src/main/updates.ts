import { createHash } from 'node:crypto'
import { chmod, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { IpcChannel } from '../shared/bridge'
import { SettingKey } from '../shared/settings'
import { createUpdateCore, isVersion, type DownloadState, type UpdateFile } from '../shared/updates'
import { fromAppWindow } from './appWindow'
import { matchesFile } from './checkedFile'
import type { SettingsStore } from './settingsStore'

/** How long after the first window opens the check on start runs. */
const START_CHECK_DELAY_MS = 5000
/** Download progress is sent at most this often. */
const PROGRESS_INTERVAL_MS = 250
const INSTALLER_CHANGED = 'The downloaded installer was changed or removed, download it again'

/** The version running here; when run from the source code, FRAITUBE_VERSION can stand in for it to try the update check. */
function currentVersion(): string {
  const override = process.env['FRAITUBE_VERSION']
  return !app.isPackaged && isVersion(override) ? override : app.getVersion()
}

function sendToWindows(channel: string, value: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, value)
  }
}

export interface UpdateService {
  /** Checks once, a few seconds from now, when Check for updates when FraiTube starts is on. */
  checkOnStart(): void
}

/**
 * Asks GitHub for the latest release, without cookies or account details, and downloads its installer
 * for this system into the Downloads folder, checked against the SHA-256 GitHub lists for it.
 */
export function registerUpdateHandlers(settings: SettingsStore): UpdateService {
  const action: DownloadState['action'] = process.platform === 'win32' ? 'install' : 'show'
  /** The downloaded installer, where it was saved and the release file it was checked against. */
  let downloaded: { path: string; file: UpdateFile } | undefined

  /** Whether the downloaded installer is still the file that was checked; another program may have changed it since. */
  function downloadIsIntact(): Promise<boolean> {
    return downloaded ? matchesFile(downloaded.path, downloaded.file.size, downloaded.file.sha256) : Promise.resolve(false)
  }

  async function saveFile(file: UpdateFile, onProgress: (received: number) => void): Promise<void> {
    const target = join(app.getPath('downloads'), file.name)
    const partial = `${target}.part`
    let lastSent = 0
    let received = 0
    const handle = await open(partial, 'w')
    try {
      const response = await fetch(file.url, { headers: { 'User-Agent': 'FraiTube' }, credentials: 'omit' })
      if (!response.ok || !response.body) {
        throw new Error(`GitHub answered ${response.status}`)
      }
      const hash = createHash('sha256')
      const reader = response.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.byteLength
        if (received > file.size) {
          throw new Error('The download is bigger than GitHub said')
        }
        hash.update(value)
        await handle.write(value)
        if (Date.now() - lastSent >= PROGRESS_INTERVAL_MS) {
          lastSent = Date.now()
          onProgress(received)
        }
      }
      await handle.close()
      if (received !== file.size || hash.digest('hex') !== file.sha256) {
        throw new Error('The downloaded file does not match the checksum GitHub lists, so it was deleted')
      }
      await rename(partial, target)
      if (process.platform !== 'win32') {
        await chmod(target, 0o755)
      }
      downloaded = { path: target, file }
    } catch (cause) {
      await handle.close().catch(() => undefined)
      await rm(partial, { force: true }).catch(() => undefined)
      throw cause
    }
  }

  const updates = createUpdateCore({
    version: currentVersion,
    platform: process.platform,
    arch: process.arch,
    action,
    fetch(url, init) {
      const headers = new Headers(init.headers)
      headers.set('User-Agent', 'FraiTube')
      return fetch(url, { ...init, headers, credentials: 'omit' })
    },
    saveFile,
    keepsDownload: (file) => downloaded?.file.sha256 === file.sha256 ? downloadIsIntact() : Promise.resolve(false),
    announceState: (state) => sendToWindows(IpcChannel.updateStateChanged, state),
    announceDownload: (download) => sendToWindows(IpcChannel.updateDownloadChanged, download)
  })

  ipcMain.handle(IpcChannel.updateState, (event) => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    return { state: updates.state(), download: updates.download() }
  })

  ipcMain.handle(IpcChannel.checkForUpdates, (event) => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    return updates.check()
  })

  ipcMain.handle(IpcChannel.downloadUpdate, (event) => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    return updates.startDownload()
  })

  // On Windows the installer opens and FraiTube closes, so the installer can replace it; on Linux the
  // AppImage shows in its folder.
  ipcMain.handle(IpcChannel.installUpdate, async (event) => {
    if (!fromAppWindow(event) || updates.download().status !== 'done' || !downloaded) {
      throw new Error('Request refused')
    }
    const { path } = downloaded
    if (action === 'show') {
      shell.showItemInFolder(path)
      return
    }
    if (!await downloadIsIntact()) {
      updates.dropDownload(INSTALLER_CHANGED)
      throw new Error(INSTALLER_CHANGED)
    }
    const failure = await shell.openPath(path)
    if (failure) {
      throw new Error(failure)
    }
    app.quit()
  })

  return {
    checkOnStart() {
      if (settings.get(SettingKey.checkUpdates) !== false) {
        setTimeout(() => void updates.check(), START_CHECK_DELAY_MS)
      }
    }
  }
}
