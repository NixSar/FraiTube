/** Where the latest FraiTube release is asked for, and where its files must come from. */
export const LATEST_RELEASE_API = 'https://api.github.com/repos/NixSar/FraiTube/releases/latest'
const RELEASE_PAGE_PREFIX = 'https://github.com/NixSar/FraiTube/releases/'
const RELEASE_FILE_PREFIX = 'https://github.com/NixSar/FraiTube/releases/download/'

/** The installer file of a release for this system and processor, with the SHA-256 GitHub lists for it. */
export interface UpdateFile {
  name: string
  url: string
  size: number
  /** In small letters. */
  sha256: string
}

/** The latest release: its version, its page, and its file for this system when it has one GitHub lists a checksum for. */
export interface Release {
  version: string
  pageUrl: string
  file?: UpdateFile
}

export interface UpdateState {
  status: 'idle' | 'checking' | 'current' | 'available' | 'failed'
  /** The version running here. */
  currentVersion: string
  /** The latest release, once a check found one. */
  latest?: Release
  error?: string
}

export interface DownloadState {
  status: 'idle' | 'downloading' | 'done' | 'failed'
  /** The version being downloaded or downloaded. */
  version?: string
  received: number
  total: number
  /** What the downloaded file offers: installing on Windows and Android, showing it in its folder on Linux. */
  action: 'install' | 'show'
  error?: string
}

interface Version {
  core: [number, number, number]
  preRelease: string
}

function parseVersion(text: string): Version | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(text)
  if (!match) {
    return undefined
  }
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], preRelease: match[4] ?? '' }
}

/** Whether a text is a version such as 0.9.6, with or without the v of a tag. */
export function isVersion(text: unknown): text is string {
  return typeof text === 'string' && text.length <= 40 && parseVersion(text) !== undefined
}

/** Below 0 when a is older than b, above 0 when it is newer, 0 when they are the same or either is not a version. A pre-release is older than its release. */
export function compareVersions(a: string, b: string): number {
  const first = parseVersion(a)
  const second = parseVersion(b)
  if (!first || !second) {
    return 0
  }
  for (let index = 0; index < 3; index++) {
    const difference = first.core[index]! - second.core[index]!
    if (difference !== 0) {
      return difference
    }
  }
  if (first.preRelease === second.preRelease) {
    return 0
  }
  if (!first.preRelease || !second.preRelease) {
    return first.preRelease ? -1 : 1
  }
  return first.preRelease < second.preRelease ? -1 : 1
}

/**
 * The name of each installer, by system and processor: the setup on Windows, the AppImage on Linux,
 * and on Android the APK, one file for every processor, asked for as 'all'.
 */
const INSTALLER_NAMES: Record<string, Record<string, RegExp>> = {
  android: {
    all: /^FraiTube-[\w.-]+\.apk$/
  },
  win32: {
    x64: /^FraiTube-[\w.-]+-setup\.exe$/,
    arm64: /^FraiTube-[\w.-]+-setup-arm64\.exe$/
  },
  linux: {
    x64: /^FraiTube-[\w.-]+-x86_64\.AppImage$/,
    arm64: /^FraiTube-[\w.-]+-aarch64\.AppImage$/
  }
}

/** Which release file is the installer for a system and processor. */
export function isInstallerFor(platform: string, arch: string, name: string): boolean {
  return INSTALLER_NAMES[platform]?.[arch]?.test(name) === true
}

function readFile(asset: unknown, platform: string, arch: string): UpdateFile | undefined {
  if (typeof asset !== 'object' || asset === null) {
    return undefined
  }
  const { name, browser_download_url: url, size, digest } = asset as Record<string, unknown>
  const sha256 = typeof digest === 'string' ? /^sha256:([0-9a-f]{64})$/i.exec(digest)?.[1] : undefined
  if (typeof name !== 'string' || !isInstallerFor(platform, arch, name) || typeof url !== 'string' || !url.startsWith(RELEASE_FILE_PREFIX) ||
    typeof size !== 'number' || !Number.isInteger(size) || size <= 0 || !sha256) {
    return undefined
  }
  return { name, url, size, sha256: sha256.toLowerCase() }
}

/**
 * The release in GitHub's reply about the latest release, with its file for this system and processor,
 * or undefined when the reply is not one, or is a draft or pre-release.
 */
export function readRelease(reply: unknown, platform: string, arch: string): Release | undefined {
  if (typeof reply !== 'object' || reply === null) {
    return undefined
  }
  const { tag_name: tag, html_url: pageUrl, draft, prerelease, assets } = reply as Record<string, unknown>
  if (!isVersion(tag) || typeof pageUrl !== 'string' || !pageUrl.startsWith(RELEASE_PAGE_PREFIX) || draft === true || prerelease === true) {
    return undefined
  }
  const file = Array.isArray(assets) ? assets.map((asset) => readFile(asset, platform, arch)).find((found) => found !== undefined) : undefined
  return { version: tag.replace(/^v/, ''), pageUrl, ...(file && { file }) }
}

/** Whether the banner shows: a newer version was found, and it is newer than the one whose banner was dismissed. */
export function showsBanner(state: UpdateState, dismissedVersion: unknown): boolean {
  const latest = state.latest
  if (state.status !== 'available' || !latest) {
    return false
  }
  return !isVersion(dismissedVersion) || compareVersions(latest.version, dismissedVersion) > 0
}

const CHECK_TIMEOUT_MS = 15_000

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export interface UpdateCoreOptions {
  /** The version running here, read at each check. */
  version(): string
  /** The system and processor whose installer is looked for. */
  platform: string
  arch: string
  action: DownloadState['action']
  /** Fetches from GitHub; each app adds what its own requests need. */
  fetch(url: string, init: RequestInit): Promise<Response>
  /** Saves the release's file, checked against its SHA-256. Rejects with the reason it failed. */
  saveFile(file: UpdateFile, onProgress: (received: number) => void): Promise<void>
  /** False when the download must not start, such as when the user said no. */
  mayDownload?(): Promise<boolean>
  /** Whether a finished download of this file is still there to use. */
  keepsDownload?(file: UpdateFile): Promise<boolean>
  announceState(state: UpdateState): void
  announceDownload(download: DownloadState): void
}

export interface UpdateCore {
  state(): UpdateState
  download(): DownloadState
  check(): Promise<UpdateState>
  startDownload(): Promise<DownloadState>
  /** Marks a finished download as failed with the reason, so it can be downloaded again. */
  dropDownload(error: string): void
}

/** The update check and download the desktop and the phone share. Each app saves and installs the file its own way. */
export function createUpdateCore(options: UpdateCoreOptions): UpdateCore {
  const { action } = options
  let state: UpdateState = { status: 'idle', currentVersion: options.version() }
  let download: DownloadState = { status: 'idle', received: 0, total: 0, action }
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
    const version = options.version()
    setState({ ...state, status: 'checking', currentVersion: version, error: undefined })
    try {
      const response = await options.fetch(LATEST_RELEASE_API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
      })
      if (!response.ok) {
        throw new Error(`GitHub answered ${response.status}`)
      }
      const latest = readRelease(await response.json(), options.platform, options.arch)
      if (!latest) {
        throw new Error('GitHub\'s answer could not be read')
      }
      setState({ status: compareVersions(latest.version, version) > 0 ? 'available' : 'current', currentVersion: version, latest })
    } catch (cause) {
      setState({ status: 'failed', currentVersion: version, error: errorText(cause) })
    }
    return state
  }

  async function save(file: UpdateFile, version: string): Promise<DownloadState> {
    if (options.mayDownload && !await options.mayDownload()) {
      return download
    }
    setDownload({ status: 'downloading', version, received: 0, total: file.size, action })
    try {
      await options.saveFile(file, (received) => {
        setDownload({ ...download, received })
      })
      setDownload({ status: 'done', version, received: file.size, total: file.size, action })
    } catch (cause) {
      setDownload({ ...download, status: 'failed', error: errorText(cause) })
    }
    return download
  }

  return {
    state: () => state,
    download: () => download,
    check() {
      checking ??= fetchLatest().finally(() => {
        checking = undefined
      })
      return checking
    },
    /** Downloads the newer release's file once; a finished download that is still there is kept. */
    async startDownload() {
      const latest = state.latest
      if (state.status !== 'available' || !latest?.file) {
        throw new Error('No update to download')
      }
      const file = latest.file
      if (download.status === 'done' && download.version === latest.version && (await options.keepsDownload?.(file) ?? true)) {
        return download
      }
      downloading ??= save(file, latest.version).finally(() => {
        downloading = undefined
      })
      return downloading
    },
    dropDownload(error) {
      setDownload({ ...download, status: 'failed', received: 0, error })
    }
  }
}

/** Whole percent of a download, 0 while its size is unknown. */
export function downloadPercent(state: Pick<DownloadState, 'received' | 'total'>): number {
  return state.total > 0 ? Math.min(100, Math.floor((state.received / state.total) * 100)) : 0
}
