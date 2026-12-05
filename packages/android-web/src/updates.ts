import type { SettingValue } from '@fraitube/app-api/settings'
import { SettingKey } from '../../shell/src/shared/settings'
import {
  createUpdateCore,
  showsBanner,
  type DownloadState,
  type UpdateFile,
  type UpdateState
} from '../../shell/src/shared/updates'

/** The question asked before the first download, since an update from GitHub does not pass through F-Droid. */
const CONSENT_TITLE = 'Download from GitHub'
const CONSENT_MESSAGE = 'Updates from GitHub skip F-Droid\'s checks. Download from GitHub?'

/** The Android side's answer when Android cleared the downloaded file from the app's cache. */
export const FILE_GONE = 'The downloaded file is gone, download it again'

/**
 * The setting the phone keeps in place of a synced one. Check for updates when FraiTube starts reads and
 * writes the phone's own setting, which is off until turned on here.
 */
export function phoneSettingKey(key: string): string {
  return key === SettingKey.checkUpdates ? SettingKey.checkUpdatesPhone : key
}

export interface UpdateServiceOptions {
  /** The version running here. */
  version: string
  settings: {
    get(key: string): unknown
    set(key: string, value: SettingValue): SettingValue
  }
  /** Fetches from GitHub, through the Android side's route that reaches only FraiTube's releases. */
  fetch: typeof fetch
  /** Asks a yes or no question. */
  confirm(title: string, message: string, yesLabel: string): Promise<boolean>
  /** Downloads the release's file on the Android side and checks it against its SHA-256. Rejects with the reason it failed. */
  saveFile(file: UpdateFile, onProgress: (received: number) => void): Promise<void>
  /** Hands the downloaded file to Android's installer. */
  installFile(): Promise<void>
  /** Shows the notification that a newer version is out. */
  notify(version: string): void
  /** Whether FraiTube is on screen, where the banner already tells of a newer version. */
  isVisible(): boolean
  announceState(state: UpdateState): void
  announceDownload(download: DownloadState): void
}

export interface UpdateService {
  state(): UpdateState
  download(): DownloadState
  check(): Promise<UpdateState>
  startDownload(): Promise<DownloadState>
  install(): Promise<void>
  /** Checks when the phone's Check for updates when FraiTube starts is on, with a notification for a newer version. */
  checkOnStart(): Promise<void>
}

/** The update check, download and install of the Android app, the same steps as on the desktop. */
export function createUpdateService(options: UpdateServiceOptions): UpdateService {
  const { settings } = options
  const core = createUpdateCore({
    version: () => options.version,
    platform: 'android',
    arch: 'all',
    action: 'install',
    fetch: (url, init) => options.fetch(url, init),
    saveFile: options.saveFile,
    async mayDownload() {
      if (settings.get(SettingKey.githubUpdatesAccepted) === true) {
        return true
      }
      if (!await options.confirm(CONSENT_TITLE, CONSENT_MESSAGE, 'Download')) {
        return false
      }
      settings.set(SettingKey.githubUpdatesAccepted, true)
      return true
    },
    announceState: options.announceState,
    announceDownload: options.announceDownload
  })

  return {
    state: core.state,
    download: core.download,
    check: core.check,
    startDownload: core.startDownload,
    async install() {
      if (core.download().status !== 'done') {
        throw new Error('Request refused')
      }
      try {
        await options.installFile()
      } catch (cause) {
        // Android may clear the app's cache; the Download button then comes back with the reason.
        if (cause instanceof Error && cause.message === FILE_GONE) {
          core.dropDownload(FILE_GONE)
          return
        }
        throw cause
      }
    },
    async checkOnStart() {
      if (settings.get(SettingKey.checkUpdatesPhone) !== true) {
        return
      }
      const found = await core.check()
      if (showsBanner(found, settings.get(SettingKey.dismissedUpdate)) && found.latest && !options.isVisible()) {
        options.notify(found.latest.version)
      }
    }
  }
}
