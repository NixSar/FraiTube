import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { decodeSyncFile, encodeSyncFile, isComputerId, isSyncFileName, syncFileName } from '../../packages/sync/src/format'
import { isNewer } from '../../packages/sync/src/merge'
import type { SyncFile } from '../../packages/sync/src/types'

const file: SyncFile = {
  format: 'fraitube-sync',
  version: 1,
  computerId: '00000000-0000-4000-8000-000000000001',
  createdAt: 1000,
  changes: [
    { table: 'subscriptions', key: 'UChIs72whgZI9w6d6FhwGGHA', data: '{"name":"Gamers Nexus"}', changedAt: 1000, removed: false },
    { table: 'history', key: 'l8qxFcaLSM4', data: null, changedAt: 999, removed: true }
  ]
}

describe('sync file format', () => {
  it('is gzip-compressed JSON that reads back the same', async () => {
    const encoded = await encodeSyncFile(file)
    expect(encoded[0]).toBe(0x1f)
    expect(encoded[1]).toBe(0x8b)
    expect(await decodeSyncFile(encoded)).toEqual(file)
  })

  it('refuses files that are not FraiTube sync files', async () => {
    await expect(decodeSyncFile(Buffer.from('plain text'))).rejects.toThrow()
    await expect(decodeSyncFile(gzipSync(JSON.stringify({ ...file, format: 'other' })))).rejects.toThrow('Not a FraiTube sync file')
    await expect(decodeSyncFile(gzipSync(JSON.stringify({ ...file, computerId: 'x' })))).rejects.toThrow('Not a FraiTube sync file')
    const badTable = { ...file, changes: [{ ...file.changes[0], table: 'Drop Table' }] }
    await expect(decodeSyncFile(gzipSync(JSON.stringify(badTable)))).rejects.toThrow('Not a FraiTube sync file')
    const removedWithData = { ...file, changes: [{ ...file.changes[1], data: '{}' }] }
    await expect(decodeSyncFile(gzipSync(JSON.stringify(removedWithData)))).rejects.toThrow('Not a FraiTube sync file')
  })

  it('refuses a change whose data is not JSON, and one from more than a day ahead', async () => {
    const now = 1_800_000_000_000
    const day = 24 * 60 * 60 * 1000
    const withChange = (change: object): Buffer => gzipSync(JSON.stringify({ ...file, changes: [{ ...file.changes[0], ...change }] }))

    await expect(decodeSyncFile(withChange({ data: '{' }), now)).rejects.toThrow('Not a FraiTube sync file')
    await expect(decodeSyncFile(withChange({ changedAt: now + day + 1 }), now)).rejects.toThrow('Not a FraiTube sync file')
    await expect(decodeSyncFile(withChange({ changedAt: Number.MAX_SAFE_INTEGER }), now)).rejects.toThrow('Not a FraiTube sync file')
    // A clock that runs some hours ahead is still taken.
    expect((await decodeSyncFile(withChange({ changedAt: now + day }), now)).changes).toHaveLength(1)
  })

  it('names files so they sort in the order they were written', () => {
    const names = [syncFileName(1_700_000_000_123, 1), syncFileName(999, 0), syncFileName(1_700_000_000_123, 0)]
    expect(names.sort()).toEqual([syncFileName(999, 0), syncFileName(1_700_000_000_123, 0), syncFileName(1_700_000_000_123, 1)])
    expect(names.every(isSyncFileName)).toBe(true)
    expect(isSyncFileName(`${syncFileName(1, 0)}.tmp`)).toBe(false)
  })

  it('knows computer IDs', () => {
    expect(isComputerId('0f0e5b8c-1a2b-4c3d-8e9f-0123456789ab')).toBe(true)
    expect(isComputerId('../other')).toBe(false)
  })
})

describe('isNewer', () => {
  it('prefers the later change, then the higher computer ID', () => {
    expect(isNewer({ changedAt: 2, computerId: 'a' }, { changedAt: 1, computerId: 'b' })).toBe(true)
    expect(isNewer({ changedAt: 1, computerId: 'b' }, { changedAt: 2, computerId: 'a' })).toBe(false)
    expect(isNewer({ changedAt: 1, computerId: 'b' }, { changedAt: 1, computerId: 'a' })).toBe(true)
    expect(isNewer({ changedAt: 1, computerId: 'a' }, { changedAt: 1, computerId: 'a' })).toBe(false)
    expect(isNewer({ changedAt: 1, computerId: 'a' }, undefined)).toBe(true)
  })
})
