import { decodeSyncFile, ENCRYPTED_HEADER_BYTES, ENCRYPTED_LENGTH_AT, ENCRYPTED_MAGIC, encodeSyncFile, MAX_SYNC_FILE_BYTES } from './format'
import type { SyncFile } from './types'

/** Rounds of the key's making. They make every guess at a code take long. */
const ROUNDS = 600_000
/** The same for everybody: the code itself is random, and all devices must make the same key from it. */
const SALT = 'FraiTube sync encryption 1'
const KEY_BYTES = 32
const KEY_ID_AT = 8
const KEY_ID_BYTES = 8
const IV_AT = 20
const IV_BYTES = 12
const TAG_BYTES = 16
const LENGTH_BYTES = 4
/** Encrypted files come in these sizes, and above the last one in multiples of it, so they do not show how much is in them. */
const SIZES = [4 * 1024, 16 * 1024, 64 * 1024]

type CryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>

/** The key a sync code gives. */
export interface SyncKey {
  /** Tells files of one code from those of another, without telling the code. */
  id: string
  aes: CryptoKey
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Makes the key of a code. This takes a moment on purpose. */
export async function deriveSyncKey(code: string): Promise<SyncKey> {
  const text = new TextEncoder()
  const material = await crypto.subtle.importKey('raw', text.encode(code.replaceAll('-', '')), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-512', salt: text.encode(SALT), iterations: ROUNDS },
    material,
    (KEY_BYTES + KEY_ID_BYTES) * 8
  ))
  const aes = await crypto.subtle.importKey('raw', bits.slice(0, KEY_BYTES), 'AES-GCM', false, ['encrypt', 'decrypt'])
  return { id: hex(bits.slice(KEY_BYTES)), aes }
}

/** What is locked together with a file: its header, its writer and its name. A file with any of them changed does not open. */
function bound(header: Uint8Array, computerId: string, name: string): Uint8Array<ArrayBuffer> {
  const place = new TextEncoder().encode(`${computerId}\n${name}`)
  const all = new Uint8Array(header.length + place.length)
  all.set(header)
  all.set(place, header.length)
  return all
}

function roundedSize(length: number): number {
  const largest = SIZES[SIZES.length - 1] ?? length
  return SIZES.find((size) => length <= size) ?? Math.ceil(length / largest) * largest
}

/**
 * Packs and locks a sync file. The file holds, in this order: the magic text, the key's ID,
 * the length of the locked part, the one-time number, and the locked part.
 */
export async function sealSyncFile(file: SyncFile, name: string, key: SyncKey): Promise<Uint8Array<ArrayBuffer>> {
  const packed = await encodeSyncFile(file)
  const plain = new Uint8Array(roundedSize(LENGTH_BYTES + packed.length))
  new DataView(plain.buffer).setUint32(0, packed.length)
  plain.set(packed, LENGTH_BYTES)

  const header = new Uint8Array(ENCRYPTED_HEADER_BYTES)
  const view = new DataView(header.buffer)
  header.set(new TextEncoder().encode(ENCRYPTED_MAGIC))
  for (let index = 0; index < KEY_ID_BYTES; index++) {
    header[KEY_ID_AT + index] = parseInt(key.id.slice(index * 2, index * 2 + 2), 16)
  }
  view.setUint32(ENCRYPTED_LENGTH_AT, plain.length + TAG_BYTES)
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  header.set(iv, IV_AT)

  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(header, file.computerId, name) }, key.aes, plain))
  const all = new Uint8Array(header.length + locked.length)
  all.set(header)
  all.set(locked, header.length)
  if (all.length > MAX_SYNC_FILE_BYTES) {
    throw new Error('The sync file is too large')
  }
  return all
}

/** The ID of the key an encrypted file is locked with, which it tells without its code. Undefined when it is not one. */
export function keyIdOf(content: Uint8Array): string | undefined {
  if (content.length < ENCRYPTED_HEADER_BYTES || new TextDecoder().decode(content.subarray(0, ENCRYPTED_MAGIC.length)) !== ENCRYPTED_MAGIC) {
    return undefined
  }
  return hex(content.subarray(KEY_ID_AT, KEY_ID_AT + KEY_ID_BYTES))
}

/** Opens an encrypted sync file. Throws when it is damaged, was changed or moved, or has another code. */
export async function openSyncFile(content: Uint8Array, computerId: string, name: string, key: SyncKey, now?: number): Promise<SyncFile> {
  if (content.length > MAX_SYNC_FILE_BYTES || keyIdOf(content) !== key.id) {
    throw new Error('Not a sync file of this sync code')
  }
  const header = content.slice(0, ENCRYPTED_HEADER_BYTES)
  const plain = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: header.slice(IV_AT), additionalData: bound(header, computerId, name) },
    key.aes,
    content.slice(ENCRYPTED_HEADER_BYTES)
  ))
  const length = new DataView(plain.buffer).getUint32(0)
  if (length > plain.length - LENGTH_BYTES) {
    throw new Error('Not a FraiTube sync file')
  }
  const file = await decodeSyncFile(plain.slice(LENGTH_BYTES, LENGTH_BYTES + length), now)
  if (file.computerId !== computerId) {
    throw new Error('The file belongs to another computer')
  }
  return file
}
