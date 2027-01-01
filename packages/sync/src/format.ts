import { gunzip, gzip } from 'node:zlib'
import { isSafeName } from '@fraitube/storage'
import { pause } from './pause'
import type { SyncChange, SyncFile } from './types'

/** The folder inside the sync location that holds one folder per computer. */
export const SYNC_ROOT_FOLDER = 'FraiTube'

/** Largest sync file read, compressed and uncompressed. */
export const MAX_SYNC_FILE_BYTES = 64 * 1024 * 1024

/** What an encrypted sync file starts with. */
export const ENCRYPTED_MAGIC = 'FTSYNC2\n'
/** The unlocked start of an encrypted sync file, which `encryption.ts` describes. */
export const ENCRYPTED_HEADER_BYTES = 32
/** Where in it the length of the locked part is. */
export const ENCRYPTED_LENGTH_AT = 16

const READABLE_NAME = /^\d{15}-\d{4}\.json\.gz$/
/** Another ending than readable files have, so versions without encryption pass these files by. */
const ENCRYPTED_NAME = /^\d{15}-\d{4}\.ftsync$/
/** A notice, which holds no records and is locked like an encrypted file. */
const NOTICE_NAME = /^\d{15}-\d{4}\.ftnote$/
const COMPUTER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MAX_KEY_LENGTH = 1000
/** Longest device name kept. */
export const MAX_DEVICE_NAME_LENGTH = 100

export function isComputerId(value: unknown): value is string {
  return typeof value === 'string' && COMPUTER_ID.test(value)
}

/** Names sort in the order the files were written. */
function timedName(createdAt: number, sequence: number, ending: string): string {
  return `${String(Math.max(0, Math.floor(createdAt))).padStart(15, '0')}-${String(sequence % 10000).padStart(4, '0')}${ending}`
}

export function syncFileName(createdAt: number, sequence: number, encrypted = false): string {
  return timedName(createdAt, sequence, encrypted ? '.ftsync' : '.json.gz')
}

/** The name of a notice, which sorts before a sync file of the same time, so it is sent first. */
export function noticeName(createdAt: number, sequence: number): string {
  return timedName(createdAt, sequence, '.ftnote')
}

export function isSyncFileName(name: string): boolean {
  return READABLE_NAME.test(name) || ENCRYPTED_NAME.test(name)
}

export function isEncryptedName(name: string): boolean {
  return ENCRYPTED_NAME.test(name)
}

export function isNoticeName(name: string): boolean {
  return NOTICE_NAME.test(name)
}

/** True for every file that is copied to and from the sync place. */
export function isCarriedName(name: string): boolean {
  return isSyncFileName(name) || isNoticeName(name)
}

/** When a sync file was written, as its name tells. */
export function syncFileTime(name: string): number {
  return Number(name.slice(0, 15))
}

/** Changes looked at before everything else gets a turn. */
const CHECKED_AT_ONCE = 500

/** Unpacks a readable file's bytes outside this thread. Fails when they are damaged or unpack to too much. */
function unpack(content: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    gunzip(content, { maxOutputLength: MAX_SYNC_FILE_BYTES }, (error, unpacked) => error ? reject(error) : resolve(unpacked))
  })
}

/** True when a copied file is whole, which can be told of an encrypted one without its code. */
export async function isWholeSyncFile(name: string, content: Uint8Array): Promise<boolean> {
  if (isEncryptedName(name) || isNoticeName(name)) {
    return content.length > ENCRYPTED_HEADER_BYTES &&
      new TextDecoder().decode(content.subarray(0, ENCRYPTED_MAGIC.length)) === ENCRYPTED_MAGIC &&
      new DataView(content.buffer, content.byteOffset, content.byteLength).getUint32(ENCRYPTED_LENGTH_AT) === content.length - ENCRYPTED_HEADER_BYTES
  }
  try {
    await unpack(content)
    return true
  } catch {
    return false
  }
}

/** Packs a sync file outside this thread. */
export function encodeSyncFile(file: SyncFile): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    gzip(JSON.stringify(file), (error, packed) => error ? reject(error) : resolve(packed))
  })
}

/** How far ahead of this computer's clock a change's time may lie: room for clocks that differ. */
const MAX_AHEAD_MS = 24 * 60 * 60 * 1000

/** True for a text the record tables can read back, which is JSON. */
function isJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/**
 * A change is taken only when the stores can live with it: its data reads back as JSON, and its time
 * is not far in the future, where it would win over every later change.
 */
function isChange(value: unknown, latest: number): value is SyncChange {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const change = value as Partial<SyncChange>
  return typeof change.table === 'string' && isSafeName(change.table) &&
    typeof change.key === 'string' && change.key.length > 0 && change.key.length <= MAX_KEY_LENGTH &&
    typeof change.changedAt === 'number' && Number.isSafeInteger(change.changedAt) && change.changedAt > 0 &&
    change.changedAt <= latest &&
    typeof change.removed === 'boolean' &&
    (change.removed ? change.data === null : typeof change.data === 'string' && isJson(change.data))
}

async function areChanges(values: readonly unknown[], latest: number): Promise<boolean> {
  for (let start = 0; start < values.length; start += CHECKED_AT_ONCE) {
    if (start > 0) {
      await pause()
    }
    if (!values.slice(start, start + CHECKED_AT_ONCE).every((value) => isChange(value, latest))) {
      return false
    }
  }
  return true
}

/** Reads a sync file. Fails for a file that is not a valid sync file. */
export async function decodeSyncFile(content: Uint8Array, now: number = Date.now()): Promise<SyncFile> {
  const latest = now + MAX_AHEAD_MS
  if (content.length > MAX_SYNC_FILE_BYTES) {
    throw new Error('The sync file is too large')
  }
  const data = JSON.parse(new TextDecoder().decode(await unpack(content))) as Partial<SyncFile>
  if (
    data.format !== 'fraitube-sync' ||
    data.version !== 1 ||
    !isComputerId(data.computerId) ||
    typeof data.createdAt !== 'number' ||
    (data.deviceName !== undefined && (typeof data.deviceName !== 'string' || data.deviceName.length > MAX_DEVICE_NAME_LENGTH)) ||
    (data.notice !== undefined && data.notice !== 'off' && data.notice !== 'newCode') ||
    !Array.isArray(data.changes) ||
    !await areChanges(data.changes, latest)
  ) {
    throw new Error('Not a FraiTube sync file')
  }
  return data as SyncFile
}
