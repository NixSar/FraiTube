import type { SettingsSection } from '@fraitube/app-api/settings'
import type { SyncDevice, SyncNotice } from '@fraitube/sync/types'

export const SyncSettingKey = {
  mode: 'sync.mode',
  folder: 'sync.folder',
  rcloneRemote: 'sync.rcloneRemote',
  rcloneProgram: 'sync.rcloneProgram',
  webdavAddress: 'sync.webdavAddress',
  webdavUser: 'sync.webdavUser',
  interval: 'sync.interval',
  place: 'sync.place',
  encryption: 'sync.encryption',
  encryptAsked: 'sync.encryptAsked'
} as const

/** Told as the last place while the sync folder was picked anew and its address is not known as a text. */
export const CHANGED_SYNC_PLACE = 'changed'

/**
 * The place a sync mode syncs through, as one text: the folder, the rclone remote or the WebDAV
 * address. A place that differs from the one synced with last holds nothing of this computer yet.
 */
export function syncPlace(mode: SyncMode, read: (key: string) => string): string {
  switch (mode) {
    case 'folder': return `folder ${read(SyncSettingKey.folder)}`
    case 'rclone': return `rclone ${read(SyncSettingKey.rcloneRemote)}`
    case 'webdav': return `webdav ${read(SyncSettingKey.webdavAddress)}`
    default: return ''
  }
}

/** True when the next sync goes to another place than the last one did. */
export function syncPlaceChanged(mode: SyncMode, read: (key: string) => string): boolean {
  const place = syncPlace(mode, read)
  const last = read(SyncSettingKey.place)
  return place !== '' && last !== '' && place !== last
}

/**
 * How this device stands to the encryption of the sync data:
 * - `ask`: sync was just set up, and nothing is sent until the user chose.
 * - `off`: it syncs readable files.
 * - `on`: it syncs files encrypted with its code.
 * - `waiting`: the sync place is encrypted and this device does not have the right code, or encryption was
 *   turned off elsewhere and the user has not confirmed it here. Nothing is sent, and nothing is lost.
 */
export type SyncEncryption = 'ask' | 'off' | 'on' | 'waiting'

export function isSyncEncryption(value: unknown): value is SyncEncryption {
  return value === 'ask' || value === 'off' || value === 'on' || value === 'waiting'
}

/** rclone exists only in the desktop app. */
export type SyncMode = 'off' | 'folder' | 'rclone' | 'webdav'

/** Longest WebDAV address or user name accepted. */
export const MAX_WEBDAV_TEXT_LENGTH = 500

/** Minutes between syncs the interval setting offers. */
export const SYNC_INTERVALS = [5, 15, 30, 60]

/** Longest sync folder or rclone executable path accepted. */
export const MAX_SYNC_PATH_LENGTH = 1000

/**
 * Sync settings. All of them belong to this computer, so they are local and never synced. The folder,
 * the rclone executable and remote and the WebDAV details are set in the sync panel, so they are
 * hidden from the form.
 */
export const syncSettings: SettingsSection = {
  title: 'Sync',
  settings: [
    {
      key: SyncSettingKey.mode,
      label: 'Sync mode',
      type: 'choice',
      options: [
        { value: 'off', label: 'Off' },
        { value: 'folder', label: 'Folder' },
        { value: 'rclone', label: 'rclone', only: 'desktop' },
        { value: 'webdav', label: 'WebDAV' }
      ],
      default: 'off',
      local: true
    },
    {
      key: SyncSettingKey.interval,
      label: 'Sync every',
      type: 'choice',
      options: SYNC_INTERVALS.map((minutes) => ({ value: String(minutes), label: `${minutes} minutes` })),
      default: '15',
      local: true
    },
    { key: SyncSettingKey.folder, label: 'Sync folder', type: 'text', maxLength: MAX_SYNC_PATH_LENGTH, default: '', local: true, hidden: true },
    {
      key: SyncSettingKey.rcloneProgram,
      label: 'Path to the rclone executable',
      type: 'text',
      maxLength: MAX_SYNC_PATH_LENGTH,
      default: '',
      local: true,
      hidden: true
    },
    { key: SyncSettingKey.rcloneRemote, label: 'rclone remote', type: 'text', maxLength: 200, default: '', local: true, hidden: true },
    { key: SyncSettingKey.webdavAddress, label: 'WebDAV address', type: 'text', maxLength: MAX_WEBDAV_TEXT_LENGTH, default: '', local: true, hidden: true },
    { key: SyncSettingKey.webdavUser, label: 'WebDAV user name', type: 'text', maxLength: MAX_WEBDAV_TEXT_LENGTH, default: '', local: true, hidden: true },
    // The place synced with last, kept by the app to notice a change of place.
    { key: SyncSettingKey.place, label: 'Last sync place', type: 'text', maxLength: MAX_SYNC_PATH_LENGTH + 20, default: '', local: true, hidden: true },
    // Kept by the app; empty until it first runs with it. The code itself is kept elsewhere.
    {
      key: SyncSettingKey.encryption,
      label: 'Encryption of sync data',
      type: 'choice',
      options: [
        { value: '', label: 'Not known yet' },
        { value: 'ask', label: 'Not chosen yet' },
        { value: 'off', label: 'Off' },
        { value: 'on', label: 'On' },
        { value: 'waiting', label: 'Waiting for the code' }
      ],
      default: '',
      local: true,
      hidden: true
    },
    // Set once the question whether to encrypt was answered.
    { key: SyncSettingKey.encryptAsked, label: 'Encryption was offered', type: 'boolean', default: false, local: true, hidden: true }
  ]
}

/** What the Settings page shows about sync. */
export interface SyncStatus {
  mode: SyncMode
  running: boolean
  /** When the last sync finished, successful or not. */
  lastSyncAt?: number
  lastError?: string
  sent: number
  received: number
  computers: number
  unreadable: number
  encryption: SyncEncryption
  /** True once the user answered whether to encrypt. */
  asked: boolean
  /** While waiting: true when no encrypted files are left, so the user may go on without encryption. */
  mayContinue: boolean
  /** While waiting: what another device tells about the code this one had. */
  notice?: SyncNotice
  /** True from the moment the user asked to change the encryption or entered a code until that is done or failed. */
  changing: boolean
  /** Why the last such change failed, until the next sync or change. */
  changeError?: string
  /** True while a change that had begun to encrypt is not finished yet. The next sync finishes it. */
  unfinished: boolean
  /** The devices whose files could not be read, which stopped turning encryption on or off. Empty when nothing did. */
  stoppedBy: string[]
  /** The other devices with files at the sync place. */
  devices: SyncDevice[]
}

/** The remotes rclone reports, or why they could not be listed. */
export interface RcloneRemotes {
  remotes: string[]
  error?: string
}

export function isSyncMode(value: unknown): value is SyncMode {
  return value === 'off' || value === 'folder' || value === 'rclone' || value === 'webdav'
}
