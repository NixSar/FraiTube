import type { SettingValue } from '@fraitube/app-api/settings'
import { SettingKey } from '../../shell/src/shared/settings'
import {
  compareVersions,
  LATEST_RELEASE_API,
  readRelease,
  showsBanner,
  type DownloadState,
  type UpdateFile,
  type UpdateState
} from '../../shell/src/shared/updates'

const CHECK_TIMEOUT_MS = 15_000

/** The question asked before the first download, since an update from GitHub does not pass through F-Droid. */
const CONSENT_TITLE = 'Download from GitHub'
const CONSENT_MESSAGE = 'Updates from GitHub skip F-Droid\'s checks. Download from GitHub?'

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

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/** The update check, download and install of the Android app, the same steps as on the desktop. */
export function createUpdateService(options: UpdateServiceOptions): UpdateService {
  const { settings } = options
  let state: UpdateState = { status: 'idle', currentVersion: options.version }
  let download: DownloadState = { status: 'idle', received: 0, total: 0, action: 'install' }
  let checking: Promise<UpdateState> | undefined
  let downloading: Promise<DownloadState> | undefined

  function setState(next: UpdateState): void {
    state = next
    options.announceState(state)
  }

  function setDownload(next: DownloadState): void {
    download = next
    options.announceDownload(download)
  }

  async function fetchLatest(): Promise<UpdateState> {
    const version = options.version
    setState({ ...state, status: 'checking', currentVersion: version, error: undefined })
    try {
      const response = await options.fetch(LATEST_RELEASE_API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
      })
      if (!response.ok) {
        throw new Error(`GitHub answered ${response.status}`)
      }
      const latest = readRelease(await response.json(), 'android', 'all')
      if (!latest) {
        throw new Error('GitHub\'s answer could not be read')
      }
      setState({ status: compareVersions(latest.version, version) > 0 ? 'available' : 'current', currentVersion: version, latest })
    } catch (cause) {
      setState({ status: 'failed', currentVersion: version, error: errorText(cause) })
    }
    return state
  }

  function check(): Promise<UpdateState> {
    checking ??= fetchLatest().finally(() => {
      checking = undefined
    })
    return checking
  }

  async function save(file: UpdateFile, version: string): Promise<DownloadState> {
    if (settings.get(SettingKey.githubUpdatesAccepted) !== true) {
      if (!await options.confirm(CONSENT_TITLE, CONSENT_MESSAGE, 'Download')) {
        return download
      }
      settings.set(SettingKey.githubUpdatesAccepted, true)
    }
    setDownload({ status: 'downloading', version, received: 0, total: file.size, action: 'install' })
    try {
      await options.saveFile(file, (received) => {
        setDownload({ ...download, received })
      })
      setDownload({ status: 'done', version, received: file.size, total: file.size, action: 'install' })
    } catch (cause) {
      setDownload({ ...download, status: 'failed', error: errorText(cause) })
    }
    return download
  }

  return {
    state: () => state,
    download: () => download,
    check,
    async startDownload() {
      const latest = state.latest
      if (state.status !== 'available' || !latest?.file) {
        throw new Error('No update to download')
      }
      if (download.status === 'done' && download.version === latest.version) {
        return download
      }
      downloading ??= save(latest.file, latest.version).finally(() => {
        downloading = undefined
      })
      return downloading
    },
    async install() {
      if (download.status !== 'done') {
        throw new Error('Request refused')
      }
      await options.installFile()
    },
    async checkOnStart() {
      if (settings.get(SettingKey.checkUpdatesPhone) !== true) {
        return
      }
      const found = await check()
      if (showsBanner(found, settings.get(SettingKey.dismissedUpdate)) && found.latest) {
        options.notify(found.latest.version)
      }
    }
  }
}
