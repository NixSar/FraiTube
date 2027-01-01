import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  createSyncEngine,
  decodeSyncFile,
  deriveSyncKey,
  encodeSyncFile,
  isEncryptedName,
  isNoticeName,
  isSyncFileName,
  MAX_OWN_FILES,
  MAX_SYNC_FILE_BYTES,
  syncFileName,
  type SyncKey,
  type SyncResult,
  type SyncRunOptions
} from '../../packages/sync/src/index'
import { cleanUp, computer, testFolder, type TestComputer } from './helpers'

const STRANGER = '00000000-0000-4000-8000-000000000001'

let key: SyncKey
let newerKey: SyncKey

beforeAll(async () => {
  key = await deriveSyncKey('K7QF-M2XD-9TRW-HB4N')
  newerKey = await deriveSyncKey('AAAA-BBBB-CCCC-DDDD')
})
afterEach(cleanUp)

function all(root: string, id: string): string[] {
  const folder = join(root, id)
  return existsSync(folder) ? readdirSync(folder).sort() : []
}

function files(root: string, device: TestComputer): string[] {
  return all(root, device.storage.computerId).filter(isSyncFileName)
}

/** A sync place with devices that each hold one record of their own. */
function place(name: string, count: number): { folder: string; root: string; devices: TestComputer[] } {
  const folder = testFolder(name)
  const devices = Array.from({ length: count }, (_, index) => {
    const device = computer(folder, 1000 + index)
    device.storage.records('items').put(`from ${index}`, { index })
    return device
  })
  return { folder, root: join(folder, 'root'), devices }
}

function keys(device: TestComputer): string[] {
  return device.storage.records('items').list().map((record) => record.key).sort()
}

/** Deletes what a run left to be deleted, as every way of syncing does once the own files have arrived. */
function deleteLeft(root: string, result: SyncResult): void {
  for (const [id, names] of Object.entries(result.toDelete)) {
    for (const name of names) {
      rmSync(join(root, id, name), { force: true })
    }
  }
}

async function run(root: string, device: TestComputer, options: SyncRunOptions = {}): Promise<SyncResult> {
  const result = await device.engine.run(root, options)
  deleteLeft(root, result)
  return result
}

const ready = async (): Promise<void> => undefined
const turnOn = (evenUnread = false): SyncRunOptions => ({ key, rewrite: { kind: 'on', evenUnread, ready } })
const turnOff = (evenUnread = false): SyncRunOptions => ({ oldKey: key, rewrite: { kind: 'off', evenUnread, ready } })
const join_ = (joined = key): SyncRunOptions => ({ key: joined, rewrite: { kind: 'join', evenUnread: false, ready } })
const change = (): SyncRunOptions => ({ key: newerKey, oldKey: key, rewrite: { kind: 'newCode', evenUnread: false, ready } })

/** Two devices that encrypt, each with the other's record. */
async function encrypted(name: string): Promise<{ folder: string; root: string; a: TestComputer; b: TestComputer }> {
  const { folder, root, devices: [a, b] } = place(name, 2)
  await run(root, a!, { key })
  await run(root, b!, { key })
  await run(root, a!, { key })
  return { folder, root, a: a!, b: b! }
}

/** Puts a file into the folder of a device that is not here. */
function plant(root: string, name: string, content: Uint8Array | string, id = STRANGER): void {
  mkdirSync(join(root, id), { recursive: true })
  writeFileSync(join(root, id, name), content)
}

function readable(id: string, time: number, itemKey: string): Promise<Uint8Array> {
  return encodeSyncFile({
    format: 'fraitube-sync', version: 1, computerId: id, createdAt: time,
    changes: [{ table: 'items', key: itemKey, data: '1', changedAt: time, removed: false }]
  })
}

describe('sync with a code', () => {
  it('writes encrypted files only and merges them on a device with the same code, which learns the name', async () => {
    const { root, devices: [a, b] } = place('code', 2)
    expect(await run(root, a!, { key, deviceName: 'Desk' })).toMatchObject({ sent: 1 })
    expect(files(root, a!).every(isEncryptedName)).toBe(true)
    const result = await run(root, b!, { key, deviceName: 'Phone' })
    expect(result).toMatchObject({ received: 1, unreadable: 0 })
    expect(result.stopped).toBeUndefined()
    expect(result.devices).toEqual([{ id: a!.storage.computerId, name: 'Desk', state: 'read', lastAt: 1000, unread: 0 }])
    // The name is remembered, although the file is not read a second time.
    expect((await run(root, b!, { key })).devices[0]?.name).toBe('Desk')
  })

  it('makes itself known also when it has nothing to send, once', async () => {
    const folder = testFolder('known')
    const root = join(folder, 'root')
    const a = computer(folder)
    await run(root, a, { key })
    await run(root, a, { key })
    expect(files(root, a)).toHaveLength(1)
  })

  it('still replaces many own files by one', async () => {
    const { root, devices: [a] } = place('many', 1)
    for (let i = 0; i <= MAX_OWN_FILES; i++) {
      a!.setTime(2000 + i)
      a!.storage.records('items').put(`item${i}`, i)
      await run(root, a!, { key })
    }
    expect(files(root, a!).length).toBeLessThan(MAX_OWN_FILES)
  })

  it('deletes readable files of other devices unread and says whose they are, also after they are gone', async () => {
    const { root, devices: [a] } = place('refuse', 1)
    plant(root, syncFileName(2000, 0), await readable(STRANGER, 2000, 'planted'))
    const expected = [{ id: STRANGER, state: 'waiting', lastAt: 2000 }]
    expect(await run(root, a!, { key })).toMatchObject({ received: 0, unreadable: 0, devices: expected })
    expect(all(root, STRANGER)).toEqual([])
    expect(keys(a!)).toEqual(['from 0'])
    expect(await run(root, a!, { key })).toMatchObject({ devices: expected })
  })

  it('refuses an encrypted file put into the folder of another device', async () => {
    const { root, devices: [a, b] } = place('moved', 2)
    await run(root, a!, { key })
    const name = files(root, a!)[0]!
    plant(root, name, readFileSync(join(root, a!.storage.computerId, name)))
    expect(await run(root, b!, { key })).toMatchObject({ received: 1, unreadable: 1 })
  })

  it('sends everything of its own again when only some of its files are gone', async () => {
    const { folder, root, devices: [a] } = place('part-gone', 1)
    await run(root, a!)
    a!.setTime(2000)
    a!.storage.records('items').put('second', 1)
    await run(root, a!)
    expect(files(root, a!)).toHaveLength(2)
    rmSync(join(root, a!.storage.computerId, files(root, a!)[0]!))
    a!.setTime(3000)
    await run(root, a!)
    const late = computer(folder)
    await run(root, late)
    expect(keys(late)).toEqual(['from 0', 'second'])
    // Once is enough.
    const sent = files(root, a!)
    a!.setTime(4000)
    await run(root, a!)
    expect(files(root, a!)).toEqual(sent)
  })

  it('sends everything of its own again when its files are gone', async () => {
    const { folder, root, devices: [a] } = place('heal', 1)
    for (const options of [{}, { key }]) {
      await run(root, a!, options)
      for (const name of files(root, a!)) {
        rmSync(join(root, a!.storage.computerId, name))
      }
      a!.setTime(options.key ? 4000 : 2000)
      a!.storage.records('items').put(options.key ? 'later' : 'sooner', 1)
      await run(root, a!, options)
      const b = computer(folder)
      await run(root, b, { ...options, lookOnly: false })
      expect(keys(b)).toEqual(options.key ? ['from 0', 'later', 'sooner'] : ['from 0', 'sooner'])
      rmSync(join(root, b.storage.computerId), { recursive: true })
      rmSync(join(root, a!.storage.computerId), { recursive: true })
    }
  })
})

describe('a device without the code', () => {
  it.each([
    ['an encrypted file', async (root: string, a: TestComputer) => {
      await run(root, a, { key })
    }],
    ['a damaged encrypted file', async (root: string) => plant(root, syncFileName(1, 0, true), 'damaged')],
    ['an empty encrypted file', async (root: string) => plant(root, syncFileName(1, 0, true), '')]
  ])('sends nothing next to %s, although it has been sending', async (_, encrypt) => {
    const { root, devices: [a, b] } = place('without', 2)
    await run(root, b!)
    const before = files(root, b!)
    await encrypt(root, a!)
    b!.setTime(3000)
    b!.storage.records('items').put('secret', 1)
    expect(await run(root, b!)).toMatchObject({ sent: 0, received: 0, encrypted: true, stopped: 'code' })
    // The device that encrypts deletes the readable files; none is added.
    expect(before).toEqual(expect.arrayContaining(files(root, b!)))
  })

  it('sends nothing next to an encrypted file that is only listed, because it could not be fetched', async () => {
    const { root, devices: [a] } = place('listed', 1)
    const listed = new Map([[STRANGER, [syncFileName(1, 0, true)]]])
    expect(await run(root, a!, { listed })).toMatchObject({ sent: 0, stopped: 'code', encrypted: true })
    expect(files(root, a!)).toEqual([])
  })

  it('only looks around when asked to, and neither merges nor writes', async () => {
    const { root, devices: [a, b] } = place('look', 2)
    await run(root, a!)
    expect(await run(root, b!, { lookOnly: true })).toMatchObject({ sent: 0, received: 0, encrypted: false })
    expect(keys(b!)).toEqual(['from 1'])
    expect(files(root, b!)).toEqual([])
  })
})

describe('checking a code', () => {
  it('accepts the code of the files found, also of its own', async () => {
    const { root, devices: [a, b] } = place('right', 2)
    await run(root, a!, { key })
    await run(root, b!, { key, checkCode: true, lookOnly: true })
    await run(root, a!, { key, checkCode: true, lookOnly: true })
  })

  it('refuses another code and changes nothing', async () => {
    const { root, devices: [a, b] } = place('wrong', 2)
    await run(root, a!, { key })
    await expect(run(root, b!, { key: newerKey, checkCode: true, lookOnly: true })).rejects.toThrow('code')
    expect(files(root, b!)).toEqual([])
    expect(keys(b!)).toEqual(['from 1'])
  })
})

describe('turning encryption on', () => {
  it('takes over what every device sent, writes it encrypted and leaves the readable files to be deleted', async () => {
    const { folder, root, devices: [a, b, c] } = place('switch', 3)
    for (const device of [a!, b!, c!]) {
      await run(root, device)
    }
    a!.setTime(3000)
    a!.storage.records('items').put('unsent', 1)
    const result = await a!.engine.run(root, turnOn())
    // The others' files are deleted only once this device's file has arrived.
    expect(files(root, b!)).toHaveLength(1)
    expect(Object.keys(result.toDelete).sort()).toEqual([b!.storage.computerId, c!.storage.computerId].sort())
    deleteLeft(root, result)
    expect(files(root, a!)).toEqual([syncFileName(3000, 0, true)])
    expect(files(root, b!)).toEqual([])
    expect(result.devices.map((device) => device.state)).toEqual(['waiting', 'waiting'])

    const late = computer(folder)
    await run(root, late, { key })
    expect(keys(late)).toEqual(['from 0', 'from 1', 'from 2', 'unsent'])
  })

  it('keeps what it took over when it later replaces its many files by one', async () => {
    const { folder, root, devices: [a, b] } = place('kept', 2)
    await run(root, b!)
    await run(root, a!, turnOn())
    for (let i = 0; i <= MAX_OWN_FILES; i++) {
      a!.setTime(2000 + i)
      a!.storage.records('items').put('changing', i)
      await run(root, a!, { key })
    }
    const late = computer(folder)
    await run(root, late, { key })
    expect(keys(late)).toEqual(['changing', 'from 0', 'from 1'])
  })

  it('stops at a file it cannot read, before anything changed, and names the device', async () => {
    const { root, devices: [a] } = place('unread', 1)
    await run(root, a!)
    const before = files(root, a!)
    plant(root, syncFileName(1, 0), 'damaged')
    let saved = false
    const options: SyncRunOptions = { key, rewrite: { kind: 'on', evenUnread: false, ready: async () => {
      saved = true
    } } }
    expect(await run(root, a!, options)).toMatchObject({ stopped: 'unread', stoppedBy: ['Device without a name'], sent: 0, toDelete: {} })
    expect(saved).toBe(false)
    expect(files(root, a!)).toEqual(before)
    expect(all(root, STRANGER)).toHaveLength(1)

    await run(root, a!, turnOn(true))
    expect(all(root, STRANGER)).toEqual([])
    expect(files(root, a!).every(isEncryptedName)).toBe(true)
  })

  it('stops at a file that is only listed too', async () => {
    const { root, devices: [a] } = place('unread-listed', 1)
    const listed = new Map([[STRANGER, [syncFileName(1, 0)]]])
    expect(await run(root, a!, { ...turnOn(), listed })).toMatchObject({ stopped: 'unread' })
  })

  it('writes nothing when the code could not be saved', async () => {
    const { root, devices: [a] } = place('unsaved', 1)
    const failing: SyncRunOptions = { key, rewrite: { kind: 'on', evenUnread: false, ready: async () => {
      throw new Error('disk full')
    } } }
    await expect(run(root, a!, failing)).rejects.toThrow('disk full')
    expect(files(root, a!)).toEqual([])
  })

  it('finishes when it was cut off after writing, after deleting a part, and when run twice', async () => {
    const { folder, root, devices: [a, b, c] } = place('cut-off', 3)
    await run(root, b!)
    await run(root, c!)
    const resume: SyncRunOptions = { key, rewrite: { kind: 'on', evenUnread: false } }
    // The app ended before a single file was deleted.
    await a!.engine.run(root, turnOn())
    expect(files(root, b!)).toHaveLength(1)
    // It ended again after one of them.
    a!.setTime(2000)
    await a!.engine.run(root, resume)
    rmSync(join(root, b!.storage.computerId, files(root, b!)[0]!))
    a!.setTime(3000)
    await run(root, a!, resume)
    expect(files(root, c!)).toEqual([])
    const late = computer(folder)
    await run(root, late, { key })
    expect(keys(late)).toEqual(['from 0', 'from 1', 'from 2'])
  })

  it('splits a very large amount over several files', async () => {
    const { folder, root, devices: [a] } = place('large', 1)
    const text = 'x'.repeat(1024 * 1024)
    for (let i = 0; i < 40; i++) {
      a!.storage.records('items').put(`big ${i}`, text)
    }
    await run(root, a!, turnOn())
    expect(files(root, a!).length).toBeGreaterThan(1)
    const b = computer(folder)
    await run(root, b, { key })
    expect(keys(b)).toHaveLength(41)
  })
})

describe('entering the code', () => {
  it('replaces the own readable files by one encrypted copy of everything, and takes nothing readable over', async () => {
    const { folder, root, devices: [a, b] } = place('join', 2)
    await run(root, b!)
    await run(root, a!, turnOn())
    b!.setTime(2000)
    b!.storage.records('items').put('meanwhile', 1)
    plant(root, syncFileName(2000, 0), await readable(STRANGER, 2000, 'planted'))
    await run(root, b!, join_())
    expect(files(root, b!)).toEqual([syncFileName(2000, 0, true)])
    await run(root, a!, { key })
    expect(keys(a!)).toEqual(['from 0', 'from 1', 'meanwhile'])
    const late = computer(folder)
    await run(root, late, { key })
    expect(keys(late)).toEqual(['from 0', 'from 1', 'meanwhile'])
  })
})

describe('turning encryption off', () => {
  it('writes everything readable, leaves the encrypted files to be deleted, and tells the other devices', async () => {
    const { folder, root, a, b } = await encrypted('off')
    a.setTime(5000)
    await run(root, a, turnOff())
    expect(files(root, a)).toEqual([syncFileName(5000, 0)])
    expect(files(root, b)).toEqual([])
    expect(all(root, a.storage.computerId).filter(isNoticeName)).toHaveLength(1)

    // The other device sends and deletes nothing by itself.
    b.storage.records('items').put('later', 1)
    expect(await run(root, b, { key })).toMatchObject({ stopped: 'notice', notice: 'off', encrypted: false, sent: 0 })
    expect(files(root, a)).toHaveLength(1)
    expect(files(root, b)).toEqual([])
    // Once the user goes on without encryption there, both have everything.
    b.setTime(6000)
    await run(root, b, turnOff())
    a.setTime(7000)
    await run(root, a, { oldKey: key })
    expect(keys(a)).toEqual(['from 0', 'from 1', 'later'])
    const late = computer(folder)
    await run(root, late)
    expect(keys(late)).toEqual(['from 0', 'from 1', 'later'])
  })

  it('leaves files that are readable already alone, for the next sync to read', async () => {
    const { root, a } = await encrypted('off-readable')
    plant(root, syncFileName(900, 0), await readable(STRANGER, 900, 'already'))
    await run(root, a, turnOff())
    expect(all(root, STRANGER)).toHaveLength(1)
    await run(root, a, { oldKey: key })
    expect(keys(a)).toContain('already')
  })

  it('stops at a file with another code unless told to go on without it', async () => {
    const { root, a, b } = await encrypted('off-other')
    await run(root, b, join_(newerKey))
    expect(await run(root, a, turnOff())).toMatchObject({ stopped: 'unread', toDelete: {} })
    expect(files(root, a).every(isEncryptedName)).toBe(true)
    await run(root, a, turnOff(true))
    expect(files(root, b)).toEqual([])
  })

  it('finishes without the files the user gave up, and leaves any other one alone', async () => {
    const { root, a, b } = await encrypted('off-cut')
    await run(root, b, join_(newerKey))
    const given = files(root, b)
    let accepted: Record<string, string[]> = {}
    // Cut off before anything was deleted.
    await a.engine.run(root, { oldKey: key, rewrite: { kind: 'off', evenUnread: true, ready: async (toDelete) => {
      accepted = structuredClone(toDelete)
    } } })
    expect(accepted[b.storage.computerId]).toEqual(given)
    plant(root, syncFileName(9000, 0, true), 'still arriving')
    const again: SyncRunOptions = { oldKey: key, rewrite: { kind: 'off', evenUnread: true, accepted } }
    // That one may have a new code, so nothing is sent until it can be told, or its device is removed.
    const before = all(root, a.storage.computerId)
    expect(await run(root, a, again)).toMatchObject({ stopped: 'unread', sent: 0 })
    expect(all(root, a.storage.computerId)).toEqual(before)
    expect(all(root, STRANGER)).toHaveLength(1)
    await expect(run(root, a, { ...again, remove: { id: STRANGER, evenUnread: false } })).rejects.toThrow('cannot read')
    const result = await run(root, a, { ...again, remove: { id: STRANGER, evenUnread: true } })
    expect(result.stopped).toBeUndefined()
    expect(result.devices.map(({ id }) => id)).not.toContain(STRANGER)
    expect(files(root, b)).toEqual([])
    expect(all(root, STRANGER)).toEqual([])
    // A file with another code that came later is a reason to stop.
    b.setTime(9500)
    b.storage.records('items').put('newer', 1)
    await run(root, b, { key: newerKey })
    expect(await run(root, a, again)).toMatchObject({ stopped: 'code', sent: 0 })
  })

  it('reads no file larger than a sync file can be', async () => {
    const { root, a, b } = await encrypted('huge')
    await run(root, a, turnOff())
    await run(root, b, join_(newerKey))
    truncateSync(join(root, b.storage.computerId, files(root, b)[0]!), MAX_SYNC_FILE_BYTES + 1)
    // The engine of an app started anew, which has not read the file before. It does not even look at its code.
    const engine = createSyncEngine({ storage: a.storage, tables: ['items'], now: () => 20_000 })
    expect(await engine.run(root, { oldKey: key })).toMatchObject({ stopped: 'unread', unreadable: 1 })
  })

  it('takes over an encrypted file that arrives late and deletes it', async () => {
    const { folder, root, a, b } = await encrypted('off-late')
    b.setTime(4000)
    b.storage.records('items').put('late', 1)
    await run(root, b, { key })
    const name = files(root, b).at(-1)!
    const path = join(root, b.storage.computerId, name)
    const content = readFileSync(path)
    rmSync(path)
    a.setTime(5000)
    await run(root, a, turnOff())

    writeFileSync(path, content)
    a.setTime(6000)
    const result = await run(root, a, { oldKey: key })
    expect(result).toMatchObject({ received: 1 })
    expect(result.stopped).toBeUndefined()
    expect(files(root, b)).toEqual([])
    const late = computer(folder)
    await run(root, late)
    expect(keys(late)).toEqual(['from 0', 'from 1', 'late'])
  })

  it('sends nothing while a late file is damaged, and nothing next to a file with a new code', async () => {
    const { folder, root, a } = await encrypted('off-again')
    await run(root, a, turnOff())
    a.setTime(6000)
    a.storage.records('items').put('secret', 1)
    plant(root, syncFileName(1, 0, true), 'still arriving')
    expect(await run(root, a, { oldKey: key })).toMatchObject({ stopped: 'unread', sent: 0, unreadable: 1 })
    // That device can be removed, so nobody is stuck with it.
    await run(root, a, { oldKey: key, remove: { id: STRANGER, evenUnread: true } })
    expect(all(root, STRANGER)).toEqual([])

    const c = computer(folder)
    await run(root, c, { key: newerKey })
    a.setTime(7000)
    a.storage.records('items').put('secret 2', 1)
    expect(await run(root, a, { oldKey: key })).toMatchObject({ stopped: 'code', sent: 0 })
    // Also when it was cut off while turning encryption off.
    expect(await run(root, a, { oldKey: key, rewrite: { kind: 'off', evenUnread: true } })).toMatchObject({ stopped: 'code', sent: 0 })
  })

  it('cannot be faked: a notice counts only from a device with the code, in its own folder and unchanged', async () => {
    const { root, a, b } = await encrypted('notice')
    await run(root, a, turnOff())
    const name = all(root, a.storage.computerId).find(isNoticeName)!
    const path = join(root, a.storage.computerId, name)
    const genuine = readFileSync(path)
    rmSync(path)

    plant(root, name, genuine)
    const changed = Uint8Array.from(genuine)
    changed[genuine.length - 1] = (changed[genuine.length - 1] ?? 0) ^ 1
    writeFileSync(path, changed)
    expect((await b.engine.run(root, { key, lookOnly: true })).notice).toBeUndefined()

    writeFileSync(path, genuine)
    expect((await b.engine.run(root, { key, lookOnly: true })).notice).toBe('off')
    // A notice about an earlier code says nothing to a device with a later one.
    expect((await b.engine.run(root, { key: newerKey, lookOnly: true })).notice).toBeUndefined()
  })
})

describe('a new code', () => {
  it('makes the devices with the earlier one stop, and loses nothing once they have it', async () => {
    const { root, devices: [a, b, c] } = place('new-code', 3)
    for (const device of [a!, b!, c!, a!, b!, c!]) {
      await run(root, device, { key })
    }
    a!.setTime(7000)
    await run(root, a!, change())
    expect(files(root, a!)).toEqual([syncFileName(7000, 0, true)])
    expect(files(root, b!)).toEqual([])

    b!.setTime(8000)
    b!.storage.records('items').put('meanwhile', 1)
    expect(await run(root, b!, { key })).toMatchObject({ stopped: 'notice', notice: 'newCode', sent: 0 })
    await run(root, b!, join_(newerKey))
    // Cut off and finished later, it leaves the files with the new code alone.
    const resumed = await run(root, a!, { key: newerKey, oldKey: key, rewrite: { kind: 'newCode', evenUnread: false } })
    expect(resumed.toDelete).toEqual({})
    expect(keys(a!)).toContain('meanwhile')
    expect(all(root, a!.storage.computerId).filter(isNoticeName)).toHaveLength(1)
  })

  it('leaves files it cannot read where they are', async () => {
    const { root, devices: [a, b] } = place('new-code-other', 2)
    await run(root, b!, { key: newerKey })
    await run(root, a!, { key })
    const third = await deriveSyncKey('EEEE-FFFF-GGGG-HHHH')
    expect((await run(root, a!, { key: third, oldKey: key, rewrite: { kind: 'newCode', evenUnread: false, ready } })).stopped).toBeUndefined()
    expect(files(root, b!)).toHaveLength(1)
  })
})

describe('two codes in one place', () => {
  it('both keep sending, and each names the other device', async () => {
    const { root, devices: [a, b] } = place('two-codes', 2)
    await run(root, a!, { key })
    await run(root, b!, { key: newerKey })
    for (const [device, own] of [[a!, key], [b!, newerKey]] as const) {
      device.setTime(5000)
      device.storage.records('items').put('more', 1)
      const result = await run(root, device, { key: own })
      expect(result).toMatchObject({ sent: 1, unreadable: 0, devices: [{ state: 'otherCode' }] })
      expect(result.stopped).toBeUndefined()
    }
  })
})

describe('removing a device', () => {
  it('takes its data over first, so a device added later gets everything', async () => {
    const { folder, root, devices: [a, b, c] } = place('remove', 3)
    for (const device of [a!, b!, c!, a!, b!, c!]) {
      await run(root, device, { key })
    }
    a!.setTime(10_000)
    const result = await run(root, a!, { key, remove: { id: b!.storage.computerId, evenUnread: false } })
    expect(result.devices.map((device) => device.id)).toEqual([c!.storage.computerId])
    expect(files(root, b!)).toEqual([])
    const late = computer(folder)
    await run(root, late, { key })
    expect(keys(late)).toEqual(['from 0', 'from 1', 'from 2'])

    // The device that took over is removed too, by one that knew the first device's data from its own files.
    await run(root, c!, { key })
    c!.setTime(11_000)
    await run(root, c!, { key, remove: { id: a!.storage.computerId, evenUnread: false } })
    await run(root, c!, { key, remove: { id: late.storage.computerId, evenUnread: false } })
    const last = computer(folder)
    await run(root, last, { key })
    expect(keys(last)).toEqual(['from 0', 'from 1', 'from 2'])
  })

  it('stops when files of it cannot be read, unless told to go on', async () => {
    const { root, devices: [a, b] } = place('unread', 2)
    await run(root, b!, { key })
    const id = b!.storage.computerId
    await expect(run(root, a!, { key: newerKey, remove: { id, evenUnread: false } })).rejects.toThrow('cannot read')
    expect(files(root, b!)).toHaveLength(1)
    await run(root, a!, { key: newerKey, remove: { id, evenUnread: true } })
    expect(files(root, b!)).toEqual([])
  })

  it('clears damaged encrypted files after encryption was turned off, also of several devices one by one', async () => {
    const { root, a } = await encrypted('remove-damaged')
    await run(root, a, turnOff())
    a.setTime(6000)
    a.storage.records('items').put('later', 1)
    const second = '00000000-0000-4000-8000-000000000002'
    plant(root, syncFileName(1, 0, true), 'damaged')
    plant(root, syncFileName(1, 0, true), 'damaged', second)
    const stopped = await run(root, a, { oldKey: key })
    expect(stopped).toMatchObject({ stopped: 'unread', sent: 0 })
    // The count makes the app ask before it removes one.
    expect(stopped.devices.filter(({ id }) => id === STRANGER || id === second).map(({ unread }) => unread)).toEqual([1, 1])
    await expect(run(root, a, { oldKey: key, remove: { id: STRANGER, evenUnread: false } })).rejects.toThrow('cannot read')
    const first = await run(root, a, { oldKey: key, remove: { id: STRANGER, evenUnread: true } })
    expect(first.devices.map(({ id }) => id)).not.toContain(STRANGER)
    // What was written before and never arrived must not be sent either.
    expect(first).toMatchObject({ sent: 0, deleteOnly: true })
    expect(all(root, STRANGER)).toEqual([])
    expect(await run(root, a, { oldKey: key, remove: { id: second, evenUnread: true } })).toMatchObject({ sent: 1 })
    expect(all(root, second)).toEqual([])
  })

  it('forgets a device whose files could all be cleared, and sends its records itself', async () => {
    const { folder, root, a, b } = await encrypted('remove-cleared')
    b.setTime(4000)
    b.storage.records('items').put('of b', 1)
    await run(root, b, { key })
    await run(root, a, turnOff())
    // Read as readable, then replaced by a file that arrives damaged.
    b.setTime(5000)
    b.storage.records('items').put('later of b', 1)
    await run(root, b, { rewrite: { kind: 'off', evenUnread: false, ready } })
    a.setTime(6000)
    await run(root, a, { oldKey: key })
    expect(keys(a)).toContain('later of b')
    rmSync(join(root, b.storage.computerId), { recursive: true })
    plant(root, syncFileName(7000, 0, true), 'damaged', b.storage.computerId)
    plant(root, syncFileName(7000, 0, true), 'damaged')
    const removal = { id: b.storage.computerId, evenUnread: true }
    expect(await run(root, a, { oldKey: key, remove: removal })).toMatchObject({ deleteOnly: true })
    // Its empty folder stays at some places, and does not bring it back.
    expect((await run(root, a, { oldKey: key })).devices.map(({ id }) => id)).toEqual([STRANGER])
    rmSync(join(root, STRANGER), { recursive: true })
    a.setTime(8000)
    await run(root, a, { oldKey: key })
    const late = computer(folder)
    await run(root, late)
    expect(keys(late)).toContain('later of b')
  })

  it('keeps showing a device of which only the damaged files could be cleared', async () => {
    const { root, a } = await encrypted('remove-part')
    await run(root, a, turnOff())
    a.setTime(6000)
    plant(root, syncFileName(1, 0, true), 'damaged')
    plant(root, syncFileName(2, 0), await readable(STRANGER, 2, 'healthy'))
    plant(root, syncFileName(1, 0, true), 'damaged', '00000000-0000-4000-8000-000000000002')
    const result = await run(root, a, { oldKey: key, remove: { id: STRANGER, evenUnread: true } })
    expect(result.devices.find(({ id }) => id === STRANGER)).toMatchObject({ unread: 0 })
    expect(all(root, STRANGER)).toEqual([syncFileName(2, 0)])
  })

  it('does not remove a device that has turned encryption on meanwhile, and sends nothing next to it', async () => {
    const { root, a, b } = await encrypted('remove-newer')
    await run(root, a, turnOff())
    a.setTime(6000)
    a.storage.records('items').put('secret', 1)
    b.setTime(6500)
    await run(root, b, join_(newerKey))
    const before = files(root, b)
    expect(await run(root, a, { oldKey: key, remove: { id: b.storage.computerId, evenUnread: true } })).toMatchObject({ stopped: 'code', sent: 0 })
    expect(files(root, b)).toEqual(before)
  })

  it('no longer shows a device whose files were deleted before', async () => {
    const { root, devices: [a] } = place('remove-waiting', 1)
    plant(root, syncFileName(2000, 0), await readable(STRANGER, 2000, 'planted'))
    await run(root, a!, { key })
    expect(await run(root, a!, { key, remove: { id: STRANGER, evenUnread: false } })).toMatchObject({ devices: [] })
    expect(await run(root, a!, { key })).toMatchObject({ devices: [] })
  })

  it('never removes this device or a name that is no device', async () => {
    const { root, devices: [a] } = place('self', 1)
    for (const id of [a!.storage.computerId, 'notes', '']) {
      await expect(run(root, a!, { key, remove: { id, evenUnread: true } })).rejects.toThrow()
    }
  })
})

it('without a code writes files as before, without a device name', async () => {
  const { root, devices: [a] } = place('plain', 1)
  await run(root, a!, { deviceName: 'Desk' })
  const file = await decodeSyncFile(readFileSync(join(root, a!.storage.computerId, files(root, a!)[0]!)))
  expect(file.deviceName).toBeUndefined()
})
