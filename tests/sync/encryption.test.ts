import { gzipSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  deriveSyncKey,
  keyIdOf,
  openSyncFile,
  sealSyncFile,
  type SyncKey
} from '../../packages/sync/src/encryption'
import {
  encodeSyncFile,
  isEncryptedName,
  isSyncFileName,
  isWholeSyncFile,
  syncFileName
} from '../../packages/sync/src/format'
import { newSyncCode, readSyncCode, SYNC_CODE_LENGTH } from '../../packages/sync/src/code'
import type { SyncFile } from '../../packages/sync/src/types'

const ID = '00000000-0000-4000-8000-000000000001'
const OTHER_ID = '00000000-0000-4000-8000-000000000002'
const NAME = syncFileName(1000, 0, true)
const file: SyncFile = {
  format: 'fraitube-sync',
  version: 1,
  computerId: ID,
  createdAt: 1000,
  deviceName: 'Living room',
  changes: [{ table: 'history', key: 'l8qxFcaLSM4', data: '{"title":"A private title"}', changedAt: 999, removed: false }]
}

let key: SyncKey
let otherKey: SyncKey

beforeAll(async () => {
  key = await deriveSyncKey('K7QF-M2XD-9TRW-HB4N')
  otherKey = await deriveSyncKey('K7QF-M2XD-9TRW-HB4P')
})

describe('sync codes', () => {
  it('are 16 letters and digits in four groups, without the ones that look alike, and differ each time', () => {
    const codes = Array.from({ length: 50 }, newSyncCode)
    for (const code of codes) {
      expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/)
      expect(code.replaceAll('-', '')).toHaveLength(SYNC_CODE_LENGTH)
    }
    expect(new Set(codes).size).toBe(50)
  })

  it('are read in small letters, without dashes, with spaces and from a QR code', () => {
    for (const text of ['K7QF-M2XD-9TRW-HB4N', 'k7qfm2xd9trwhb4n', ' k7qf m2xd 9trw hb4n ', 'fraitube-sync:K7QF-M2XD-9TRW-HB4N']) {
      expect(readSyncCode(text)).toBe('K7QF-M2XD-9TRW-HB4N')
    }
    for (const text of ['', 'K7QF-M2XD-9TRW-HB4', 'K7QF-M2XD-9TRW-HB4NN', 'K7QF-M2XD-9TRW-HB40', 'https://example.org', undefined, 5]) {
      expect(readSyncCode(text)).toBeUndefined()
    }
  })

  it('give the same key each time, and another key for another code', async () => {
    const again = await deriveSyncKey('K7QF-M2XD-9TRW-HB4N')
    // Fixed, so every version of both apps makes the same key.
    expect(again.id).toBe(key.id)
    expect(key.id).toMatch(/^[0-9a-f]{16}$/)
    expect(otherKey.id).not.toBe(key.id)
  })
})

describe('encrypted sync files', () => {
  it('read back the same and show nothing of what is in them', async () => {
    const sealed = await sealSyncFile(file, NAME, key)
    expect(await openSyncFile(sealed, ID, NAME, key)).toEqual(file)
    const text = Buffer.from(sealed).toString('latin1')
    expect(text).not.toContain('private')
    expect(text).not.toContain('Living')
    expect(keyIdOf(sealed)).toBe(key.id)
  })

  it('come in rounded sizes', async () => {
    const small = await sealSyncFile({ ...file, changes: [] }, NAME, key)
    const usual = await sealSyncFile(file, NAME, key)
    expect(small.length).toBe(usual.length)
    const many = { ...file, changes: Array.from({ length: 5000 }, () => ({ ...file.changes[0]!, key: crypto.randomUUID() })) }
    const large = await sealSyncFile(many, NAME, key)
    expect((large.length - small.length) % 4096).toBe(0)
    expect((await openSyncFile(large, ID, NAME, key)).changes).toHaveLength(5000)
  })

  it('are never locked the same way twice', async () => {
    const one = await sealSyncFile(file, NAME, key)
    const two = await sealSyncFile(file, NAME, key)
    expect(Buffer.from(one).equals(Buffer.from(two))).toBe(false)
  })

  it('are refused with another code, under another name, from another device, or changed anywhere', async () => {
    const sealed = await sealSyncFile(file, NAME, key)
    await expect(openSyncFile(sealed, ID, NAME, otherKey)).rejects.toThrow()
    await expect(openSyncFile(sealed, ID, syncFileName(1001, 0, true), key)).rejects.toThrow()
    await expect(openSyncFile(sealed, OTHER_ID, NAME, key)).rejects.toThrow()
    for (const place of [0, 9, 17, 21, 31, 60, sealed.length - 1]) {
      const changed = Uint8Array.from(sealed)
      changed[place] = (changed[place] ?? 0) ^ 1
      await expect(openSyncFile(changed, ID, NAME, key)).rejects.toThrow()
    }
    await expect(openSyncFile(sealed.slice(0, -1), ID, NAME, key)).rejects.toThrow()
    await expect(openSyncFile(new Uint8Array(0), ID, NAME, key)).rejects.toThrow()
  })
})

describe('names and wholeness of both kinds of file', () => {
  it('tells encrypted names from readable ones, and keeps them in the order written', () => {
    expect(isEncryptedName(NAME)).toBe(true)
    expect(isEncryptedName(syncFileName(1000, 0))).toBe(false)
    expect(isSyncFileName(NAME)).toBe(true)
    expect(isSyncFileName(syncFileName(1000, 0))).toBe(true)
    // What versions without encryption look for, so they pass encrypted files by.
    expect(/^\d{15}-\d{4}\.json\.gz$/.test(NAME)).toBe(false)
    expect([syncFileName(2000, 0, true), NAME].sort()[0]).toBe(NAME)
  })

  it('knows a whole file from a cut-off one without the code', async () => {
    const sealed = await sealSyncFile(file, NAME, key)
    expect(await isWholeSyncFile(NAME, sealed)).toBe(true)
    expect(await isWholeSyncFile(NAME, sealed.slice(0, 100))).toBe(false)
    expect(await isWholeSyncFile(NAME, gzipSync('x'))).toBe(false)
    expect(await isWholeSyncFile(syncFileName(1, 0), await encodeSyncFile(file))).toBe(true)
    expect(await isWholeSyncFile(syncFileName(1, 0), sealed)).toBe(false)
  })
})
