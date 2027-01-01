/** One change of one record, as written into a sync file. */
export interface SyncChange {
  table: string
  key: string
  /** The record's data as stored, JSON text, or null for a removal marker. */
  data: string | null
  changedAt: number
  removed: boolean
}

/** The content of one sync file. */
export interface SyncFile {
  format: 'fraitube-sync'
  version: 1
  /** The computer that wrote the file and made every change in it. */
  computerId: string
  createdAt: number
  /** What the device calls itself. Only encrypted files carry it. */
  deviceName?: string
  /** What a notice tells. Only the files that are notices carry it. */
  notice?: SyncNotice
  changes: SyncChange[]
}

/**
 * What a notice tells the devices that have the code it is locked with: encryption was turned off, or
 * the code was replaced by a new one. Either way that code is no longer used.
 */
export type SyncNotice = 'off' | 'newCode'

/**
 * How another device stands to this one: its files are read here, they have a code this device does not
 * have, or they were deleted, so the device has to be opened before it sends again.
 */
export type SyncDeviceState = 'read' | 'otherCode' | 'waiting'

/** Another device whose files are in the sync place. */
export interface SyncDevice {
  id: string
  /** Known once an encrypted file of the device was read. */
  name?: string
  state: SyncDeviceState
  /** When its last file was written. */
  lastAt: number
  /** Its files that this device could not read: another code, or damaged. */
  unread: number
}

/** What one sync run did. */
export interface SyncResult {
  /** Own changes written for the other computers. */
  sent: number
  /** Changes from other computers that won and were applied. */
  received: number
  /** Other computers whose folders were found. */
  computers: number
  /** Files of other computers that could not be read, for example while they are still arriving. */
  unreadable: number
  /** Keys whose records changed in each table, so open windows can be told. */
  changedKeys: Record<string, string[]>
  /** The other devices with files in the sync place. */
  devices: SyncDevice[]
  /** True when other computers have encrypted files in the sync place. */
  encrypted: boolean
  /** The notice about this computer's code, when there is one. */
  notice?: SyncNotice
  /**
   * Why nothing was sent: encrypted files whose code this computer does not have, a notice about its
   * code, or files that have to be read first.
   */
  stopped?: 'code' | 'notice' | 'unread'
  /** True when nothing was written and the own files stay as they are at the sync place: only `toDelete` counts. */
  deleteOnly?: true
  /** The names of the devices whose files could not be read, when that stopped the run. */
  stoppedBy?: string[]
  /**
   * Files of other computers to delete, by computer ID: they were taken over, or are readable where only
   * encrypted ones belong. They are deleted only once this computer's own files have arrived.
   */
  toDelete: Record<string, string[]>
}
