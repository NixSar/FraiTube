import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createSyncRunner, type SyncRunner } from '../../packages/shell/src/main/syncRunner'
import { CHANGED_SYNC_PLACE, SyncSettingKey, type SyncStatus } from '../../packages/shell/src/shared/syncSettings'
import { isEncryptedName, isNoticeName, isSyncFileName, resetSyncState, syncFileName, syncWithFolder, type SyncRunOptions } from '../../packages/sync/src/index'
import { cleanUp, computer, testFolder, type TestComputer } from '../sync/helpers'

afterEach(cleanUp)

interface Device extends TestComputer {
  name: string
  runner: SyncRunner
  /** Starts the app anew: only what is saved is left. */
  restart(): void
  values: Map<string, unknown>
  statuses: SyncStatus[]
  /** Whether every file could be read, as told with each merge. */
  allRead: boolean[]
  /** What is thrown by the next syncs, for a place that cannot be reached. */
  fail: { error?: Error; afterRun?: boolean }
  saved: { text?: string }
  /** The syncs asked for so far. */
  syncs: SyncRunOptions[]
  add(key: string): void
  files(): string[]
  keys(): string[]
}

const STRANGER = '00000000-0000-4000-8000-000000000001'
/** Later on every device each time it is asked, so changes and files are in the order made. */
let clock = 1000

function device(folder: string, name: string, encryption: '' | 'off' = 'off'): Device {
  const base = computer(folder)
  base.storage.records('items').put(`from ${name}`, name)
  const values = new Map<string, unknown>([
    [SyncSettingKey.mode, encryption === 'off' ? 'folder' : 'off'],
    [SyncSettingKey.interval, '15'],
    [SyncSettingKey.folder, folder],
    [SyncSettingKey.place, encryption === 'off' ? `folder ${folder}` : ''],
    [SyncSettingKey.encryption, encryption],
    [SyncSettingKey.encryptAsked, false]
  ])
  const statuses: SyncStatus[] = []
  const allRead: boolean[] = []
  const fail: Device['fail'] = {}
  const saved: Device['saved'] = {}
  const afterSync: SyncRunOptions[] = []
  const start = (): SyncRunner => createSyncRunner({
    settings: { get: (key) => values.get(key), set: (key, value) => values.set(key, value) },
    codeStore: {
      get: async () => saved.text,
      set: async (text) => {
        saved.text = text
      }
    },
    deviceName: name,
    isOn: () => values.get(SyncSettingKey.mode) !== 'off',
    sync: async (options: SyncRunOptions) => {
      afterSync.push(options)
      if (fail.error && !fail.afterRun) throw fail.error
      if (values.get(SyncSettingKey.mode) === 'off') return undefined
      const place = `folder ${String(values.get(SyncSettingKey.folder))}`
      if (values.get(SyncSettingKey.place) !== place) {
        if (values.get(SyncSettingKey.place) !== '') resetSyncState(base.storage)
        values.set(SyncSettingKey.place, place)
      }
      base.setTime(clock += 10)
      const result = await syncWithFolder(fail.error && options.rewrite ? { run: async (root, given) => {
        await base.engine.run(root, given)
        throw fail.error!
      } } : base.engine, String(values.get(SyncSettingKey.folder)), options)
      return result
    },
    announceStatus: (status) => statuses.push(status),
    announceChanges: (_changed, all) => allRead.push(all),
    now: () => clock
  })
  const runner = start()
  // Sync is set up while the app runs.
  values.set(SyncSettingKey.mode, 'folder')
  const result: Device = {
    ...base,
    name,
    runner,
    restart() {
      result.runner = start()
    },
    values,
    statuses,
    allRead,
    fail,
    saved,
    syncs: afterSync,
    add(key) {
      base.setTime(clock += 10)
      base.storage.records('items').put(key, 1)
    },
    files() {
      const own = join(String(values.get(SyncSettingKey.folder)), 'FraiTube', base.storage.computerId)
      return existsSync(own) ? readdirSync(own).filter(isSyncFileName) : []
    },
    keys: () => base.storage.records('items').list().map((record) => record.key).sort()
  }
  return result
}

function devices(name: string, ...names: string[]): { folder: string; list: Device[] } {
  const folder = testFolder(name)
  return { folder, list: names.map((one) => device(folder, one)) }
}

/** Devices that all encrypt with one code. */
async function encrypted(name: string, ...names: string[]): Promise<{ folder: string; list: Device[]; code: string }> {
  const { folder, list } = devices(name, ...names)
  await list[0]!.runner.turnOn(false)
  const code = String(await list[0]!.runner.code())
  for (const one of list.slice(1)) {
    await one.runner.enterCode(code)
  }
  for (const one of list) {
    await one.runner.run()
  }
  return { folder, list, code }
}

function plant(folder: string, name: string, text = 'damaged'): string {
  const path = join(folder, 'FraiTube', STRANGER, name)
  mkdirSync(join(folder, 'FraiTube', STRANGER), { recursive: true })
  writeFileSync(path, text)
  return path
}

const readable = (one: Device): boolean => one.files().some((name) => !isEncryptedName(name))

describe('setting sync up', () => {
  it('sends nothing until the user chose, and then as chosen', async () => {
    const a = device(testFolder('setup'), 'a', '')
    expect(await a.runner.run()).toMatchObject({ encryption: 'ask', sent: 0 })
    // The place is known now, which must not count as having synced before.
    a.restart()
    expect(await a.runner.run()).toMatchObject({ encryption: 'ask' })
    expect(a.files()).toEqual([])
    expect(await a.runner.turnOff(false)).toMatchObject({ encryption: 'off', sent: 1 })
    expect(readable(a)).toBe(true)
    // Asked and answered, so it is not offered again.
    expect(a.values.get(SyncSettingKey.encryptAsked)).toBe(true)
  })

  it('asks for the code when the other devices encrypt, whatever is chosen', async () => {
    const { folder } = await encrypted('setup-encrypted', 'a')
    const b = device(folder, 'b', '')
    expect(await b.runner.turnOff(false)).toMatchObject({ encryption: 'waiting' })
    const c = device(folder, 'c', '')
    expect(await c.runner.turnOn(false)).toMatchObject({ encryption: 'waiting' })
    const d = device(folder, 'd', '')
    expect(await d.runner.run()).toMatchObject({ encryption: 'waiting' })
    expect([b, c, d].flatMap((one) => one.files())).toEqual([])
    expect(c.saved.text).toBeUndefined()
  })

  it('goes on syncing on a device that synced before the update', async () => {
    const a = device(testFolder('setup-before'), 'a')
    a.values.set(SyncSettingKey.encryption, '')
    a.restart()
    expect(await a.runner.run()).toMatchObject({ encryption: 'off', sent: 1 })
  })
})

describe('turning encryption on', () => {
  it('makes a code on the first device, asks for it on the second, and joins them once it is entered', async () => {
    const { list: [a, b] } = devices('runner', 'a', 'b')
    await a!.runner.run()
    await b!.runner.run()

    expect(await a!.runner.turnOn(false)).toMatchObject({ encryption: 'on' })
    const code = await a!.runner.code()
    expect(code).toMatch(/^[2-9A-Z]{4}(-[2-9A-Z]{4}){3}$/)
    expect(readable(a!) || readable(b!)).toBe(false)

    // The second device stops by itself and keeps what is changed there.
    b!.add('meanwhile')
    expect(await b!.runner.run()).toMatchObject({ encryption: 'waiting', mayContinue: false, sent: 0 })
    expect(b!.files()).toEqual([])
    expect(await b!.runner.enterCode(String(code).toLowerCase())).toMatchObject({ encryption: 'on' })
    expect(await a!.runner.run()).toMatchObject({ devices: [{ name: 'b', state: 'read' }] })
    expect(a!.keys()).toEqual(['from a', 'from b', 'meanwhile'])
    expect(b!.keys()).toEqual(['from a', 'from b', 'meanwhile'])
  })

  it('deletes what a device without encryption sends, and gets it once that device has the code', async () => {
    const { folder, list: [a], code } = await encrypted('runner-old', 'a')
    // A version without encryption takes no notice of the encrypted files.
    const old = computer(folder)
    old.setTime(clock += 10)
    old.storage.records('items').put('from old', 1)
    await old.engine.run(join(folder, 'FraiTube'), { key: undefined, oldKey: undefined, rewrite: { kind: 'off', evenUnread: true, ready: async () => undefined } })
    expect(await a!.runner.run()).toMatchObject({ received: 0, devices: [{ id: old.storage.computerId, state: 'waiting' }] })
    expect(a!.keys()).toEqual(['from a'])
    expect(code).toBeDefined()
  })

  it('stops at a file that cannot be read and names its device, until told to go on', async () => {
    const { folder, list: [a] } = devices('runner-unread', 'a')
    await a!.runner.run()
    const path = plant(folder, syncFileName(1, 0))
    expect(await a!.runner.turnOn(false)).toMatchObject({ encryption: 'off', stoppedBy: ['Device without a name'] })
    expect(a!.saved.text).toBeUndefined()
    expect(existsSync(path)).toBe(true)
    // The next sync no longer tells it.
    expect((await a!.runner.run()).stoppedBy).toEqual([])
    expect(await a!.runner.turnOn(true)).toMatchObject({ encryption: 'on', stoppedBy: [] })
    expect(existsSync(path)).toBe(false)
  })

  it('changes nothing when the place cannot be reached or sync is off', async () => {
    const { list: [a] } = devices('runner-offline', 'a')
    a!.fail.error = new Error('not reachable')
    await expect(a!.runner.turnOn(false)).rejects.toThrow('not reachable')
    a!.fail.error = undefined
    a!.values.set(SyncSettingKey.mode, 'off')
    await expect(a!.runner.turnOn(false)).rejects.toThrow('Set up sync first')
    expect(a!.saved.text).toBeUndefined()
    expect(a!.runner.status().encryption).toBe('off')
  })

  it('is finished by the next sync when it was cut off', async () => {
    const { list: [a, b] } = devices('runner-cut', 'a', 'b')
    await b!.runner.run()
    a!.fail = Object.assign(a!.fail, { error: new Error('connection lost'), afterRun: true })
    await expect(a!.runner.turnOn(false)).rejects.toThrow('connection lost')
    expect(readable(b!)).toBe(true)
    a!.fail.error = undefined
    a!.restart()
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on' })
    expect(readable(a!) || readable(b!)).toBe(false)
    expect(a!.keys()).toEqual(['from a', 'from b'])
    // Finished means finished: from now on readable files are deleted unread.
    expect(JSON.parse(a!.saved.text!)).toEqual({ code: await a!.runner.code() })
  })

  it('finishes also when the app ended between saving the code and the setting', async () => {
    const { list: [a] } = devices('runner-between', 'a')
    await a!.runner.run()
    a!.saved.text = JSON.stringify({ code: 'K7QF-M2XD-9TRW-HB4N', unfinished: 'on', evenUnread: false })
    a!.restart()
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on' })
    expect(readable(a!)).toBe(false)
  })
})

describe('entering a code', () => {
  it('refuses a wrong code and changes nothing', async () => {
    const { list: [a, b] } = devices('runner-wrong', 'a', 'b')
    await a!.runner.turnOn(false)
    await b!.runner.run()
    await expect(b!.runner.enterCode('not a code')).rejects.toThrow('16 letters and digits')
    await expect(b!.runner.enterCode('AAAA-BBBB-CCCC-DDDD')).rejects.toThrow('not the code of your other devices')
    expect(b!.saved.text).toBeUndefined()
    expect(b!.files()).toEqual([])
    expect(b!.runner.status()).toMatchObject({ encryption: 'waiting', running: false })
  })

  it('sends nothing when the saved code is gone, and goes on once it is back', async () => {
    const { list: [a], code } = await encrypted('runner-gone', 'a')
    const text = a!.saved.text
    a!.saved.text = undefined
    a!.restart()
    a!.add('secret')
    const before = a!.files()
    expect(await a!.runner.run()).toMatchObject({ encryption: 'waiting', sent: 0 })
    expect(a!.files()).toEqual(before)
    a!.saved.text = text
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on', sent: 1 })
    a!.saved.text = undefined
    await a!.runner.run()
    expect(await a!.runner.enterCode(code)).toMatchObject({ encryption: 'on' })
  })

  it('joins two devices that turned encryption on at the same time', async () => {
    const { folder, list: [a, b] } = devices('runner-both', 'a', 'b')
    await a!.runner.turnOn(false)
    // As if the first device's files had not arrived yet.
    const away = join(folder, 'FraiTube', a!.storage.computerId)
    const held = readdirSync(away)
    rmSync(away, { recursive: true })
    await b!.runner.turnOn(false)
    expect(held).toHaveLength(1)
    await a!.runner.run()
    a!.add('later')
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on', sent: 1, devices: [{ state: 'otherCode' }] })
    expect(await b!.runner.run()).toMatchObject({ encryption: 'on', devices: [{ state: 'otherCode' }] })
    await b!.runner.enterCode(await a!.runner.code())
    expect(await a!.runner.run()).toMatchObject({ devices: [{ state: 'read' }] })
    expect(a!.keys()).toEqual(['from a', 'from b', 'later'])
    expect(b!.keys()).toEqual(['from a', 'from b', 'later'])
  })
})

describe('turning encryption off', () => {
  it('asks on every other device before it goes on without encryption, and loses nothing', async () => {
    const { folder, list: [a, b, c] } = await encrypted('runner-off', 'a', 'b', 'c')
    b!.add('unsent on b')
    expect(await a!.runner.turnOff(false)).toMatchObject({ encryption: 'off' })
    expect(await a!.runner.code()).toBeUndefined()

    for (const one of [b!, c!]) {
      expect(await one.runner.run()).toMatchObject({ encryption: 'waiting', notice: 'off', mayContinue: true, sent: 0 })
      expect(one.files()).toEqual([])
      expect(await one.runner.turnOff(false)).toMatchObject({ encryption: 'off' })
    }
    await a!.runner.run()
    const all = ['from a', 'from b', 'from c', 'unsent on b']
    expect(a!.keys()).toEqual(all)
    const d = device(folder, 'd', '')
    await d.runner.turnOff(false)
    expect(d.keys()).toEqual([...all, 'from d'].sort())
  })

  it('does not go on without encryption while encrypted files are left', async () => {
    const { list: [a, b] } = await encrypted('runner-off-left', 'a', 'b')
    await a!.runner.newCode()
    await b!.runner.run()
    await expect(b!.runner.turnOff(false)).rejects.toThrow('encrypted files')
    expect(b!.runner.status().encryption).toBe('waiting')
    expect(readable(b!)).toBe(false)
  })

  it('never lets an old notice switch a device by itself', async () => {
    const { folder, list: [a, b] } = await encrypted('runner-replay', 'a', 'b')
    await a!.runner.turnOff(false)
    await a!.runner.turnOn(false)
    // The place hides the files with the new code and shows the old notice.
    const own = join(folder, 'FraiTube', a!.storage.computerId)
    expect(readdirSync(own).some(isNoticeName)).toBe(true)
    for (const name of a!.files()) {
      rmSync(join(own, name))
    }
    b!.add('secret')
    for (let i = 0; i < 3; i++) {
      expect(await b!.runner.run()).toMatchObject({ encryption: 'waiting', sent: 0 })
    }
    expect(b!.files().every(isEncryptedName)).toBe(true)
  })

  it('takes over encrypted files that arrive late', async () => {
    const { folder, list: [a, b] } = await encrypted('runner-late', 'a', 'b')
    b!.add('late')
    await b!.runner.run()
    // The late file is as the other device wrote it.
    const theirs = join(folder, 'FraiTube', b!.storage.computerId)
    const late = b!.files().map((name) => [name, readFileSync(join(theirs, name))] as const)
    rmSync(theirs, { recursive: true })
    await a!.runner.turnOff(false)
    mkdirSync(theirs)
    for (const [name, content] of late) {
      writeFileSync(join(theirs, name), content)
    }
    a!.restart()
    expect(await a!.runner.run()).toMatchObject({ encryption: 'off' })
    expect(b!.files()).toEqual([])
    expect(a!.keys()).toContain('late')
  })

  it('stops at a file with another code, until told to go on', async () => {
    const { folder, list: [a] } = await encrypted('runner-off-unread', 'a')
    plant(folder, syncFileName(1, 0, true))
    expect(await a!.runner.turnOff(false)).toMatchObject({ encryption: 'on', stoppedBy: ['Device without a name'] })
    expect(await a!.runner.turnOff(true)).toMatchObject({ encryption: 'off' })
    expect(await a!.runner.run()).toMatchObject({ encryption: 'off' })
  })

  it('still takes over late files when encryption is turned on again', async () => {
    const { folder, list: [a, b] } = await encrypted('runner-late-on', 'a', 'b')
    b!.add('late')
    await b!.runner.run()
    const theirs = join(folder, 'FraiTube', b!.storage.computerId)
    const late = b!.files().map((name) => [name, readFileSync(join(theirs, name))] as const)
    rmSync(theirs, { recursive: true })
    await a!.runner.turnOff(false)
    mkdirSync(theirs)
    for (const [name, content] of late) {
      writeFileSync(join(theirs, name), content)
    }
    expect(await a!.runner.turnOn(false)).toMatchObject({ encryption: 'on' })
    expect(a!.keys()).toContain('late')
  })

  it('is finished by the next sync also when the files given up are still there', async () => {
    const { folder, list: [a] } = await encrypted('runner-off-cut', 'a')
    const other = device(folder, 'other', '')
    await other.runner.run()
    await other.runner.newCode()
    a!.fail.error = new Error('connection lost')
    a!.fail.afterRun = true
    await expect(a!.runner.turnOff(true)).rejects.toThrow('connection lost')
    a!.fail.error = undefined
    a!.restart()
    expect(await a!.runner.run()).toMatchObject({ encryption: 'off' })
    expect(other.files()).toEqual([])
    expect(readable(a!)).toBe(true)
  })

  it('waits for a file that cannot be read before it finishes, and finishes once its device is removed', async () => {
    const { folder, list: [a] } = await encrypted('runner-off-cut-late', 'a')
    a!.fail.error = new Error('connection lost')
    a!.fail.afterRun = true
    await expect(a!.runner.turnOff(false)).rejects.toThrow('connection lost')
    a!.fail.error = undefined
    a!.restart()
    plant(folder, syncFileName(1, 0, true))
    a!.add('later')
    expect(await a!.runner.run()).toMatchObject({ sent: 0, unreadable: 1 })
    expect(JSON.parse(a!.saved.text!)).toMatchObject({ unfinished: 'off' })
    await a!.runner.removeDevice(STRANGER, true)
    expect(JSON.parse(a!.saved.text!)).not.toHaveProperty('unfinished')
    expect(await a!.runner.run()).toMatchObject({ encryption: 'off', devices: [], unreadable: 0 })
  })

  it('lets a device with a damaged file be removed, which stops every sync', async () => {
    const { folder, list: [a] } = await encrypted('runner-off-damaged', 'a')
    await a!.runner.turnOff(false)
    plant(folder, syncFileName(1, 0, true))
    a!.add('later')
    expect(await a!.runner.run()).toMatchObject({ sent: 0, devices: [{ id: STRANGER, unread: 1 }] })
    await expect(a!.runner.removeDevice(STRANGER, false)).rejects.toThrow('cannot read')
    await a!.runner.removeDevice(STRANGER, true)
    expect(await a!.runner.run()).toMatchObject({ devices: [], unreadable: 0 })
    expect(a!.files()).toHaveLength(2)
  })

  it('waits again when encryption is turned on anew elsewhere, with a new code', async () => {
    const { list: [a, b], code } = await encrypted('runner-again', 'a', 'b')
    await a!.runner.turnOff(false)
    await b!.runner.run()
    await b!.runner.turnOff(false)
    await b!.runner.turnOn(false)
    expect(await b!.runner.code()).not.toBe(code)
    a!.add('secret')
    expect(await a!.runner.run()).toMatchObject({ encryption: 'waiting', sent: 0 })
    expect(readable(a!)).toBe(false)
    expect(await a!.runner.enterCode(await b!.runner.code())).toMatchObject({ encryption: 'on' })
  })
})

describe('a new code', () => {
  it('makes the other devices ask for it, and refuses the old one', async () => {
    const { list: [a, b, c], code } = await encrypted('runner-new', 'a', 'b', 'c')
    b!.add('unsent on b')
    await a!.runner.newCode()
    const second = String(await a!.runner.code())
    expect(second).not.toBe(code)
    for (const one of [b!, c!]) {
      expect(await one.runner.run()).toMatchObject({ encryption: 'waiting', notice: 'newCode', sent: 0 })
      await expect(one.runner.enterCode(code)).rejects.toThrow()
      expect(await one.runner.enterCode(second)).toMatchObject({ encryption: 'on' })
    }
    await a!.runner.run()
    expect(a!.keys()).toEqual(['from a', 'from b', 'from c', 'unsent on b'])
  })

  it('starts again on a waiting device when the code is lost everywhere, and encryption can be turned off there', async () => {
    const { folder, list: [a] } = await encrypted('runner-lost', 'a')
    const b = device(folder, 'b', '')
    expect(await b.runner.run()).toMatchObject({ encryption: 'waiting' })
    expect(await b.runner.newCode()).toMatchObject({ encryption: 'on', devices: [{ state: 'otherCode' }] })
    // The files of the lost code stay until their device is removed.
    expect(a!.files()).toHaveLength(1)
    await b.runner.removeDevice(a!.storage.computerId, true)
    expect(a!.files()).toEqual([])
    expect(await b.runner.turnOff(false)).toMatchObject({ encryption: 'off' })
    expect(readable(b)).toBe(true)
  })

  it('reads what was sent readable before it starts again, and stops at what it cannot read', async () => {
    const { folder, list: [a, b, c] } = await encrypted('runner-new-after-off', 'a', 'b', 'c')
    c!.add('only on c')
    await c!.runner.run()
    await a!.runner.turnOff(false)
    expect(await b!.runner.run()).toMatchObject({ encryption: 'waiting', notice: 'off' })
    const path = plant(folder, syncFileName(1, 0))
    expect(await b!.runner.newCode()).toMatchObject({ encryption: 'waiting', stoppedBy: ['Device without a name'] })
    expect(existsSync(path)).toBe(true)
    expect(await b!.runner.newCode(true)).toMatchObject({ encryption: 'on' })
    expect(b!.keys()).toContain('only on c')
    expect(readable(a!)).toBe(false)
  })

  it('stops when the place is changed meanwhile, and reads what is there with the next sync', async () => {
    const { folder: first, list: [a] } = await encrypted('runner-new-moved', 'a')
    const { folder, list: [other] } = devices('runner-new-moved-2', 'other')
    await other!.runner.run()
    const code = await a!.runner.code()
    a!.syncs.length = 0
    const making = a!.runner.newCode()
    // The user picks the other place as soon as the first look has begun.
    while (a!.syncs.length === 0) await new Promise((resolve) => setTimeout(resolve))
    a!.values.set(SyncSettingKey.folder, folder)
    await expect(making).rejects.toThrow('The sync place was changed')
    expect(other!.files()).toHaveLength(1)
    expect(await a!.runner.code()).toBe(code)
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on', received: 1 })
    expect(a!.keys()).toEqual(['from a', 'from other'])
    expect(first).not.toBe(folder)
  })

  it('notes nothing when the place is changed as a sync starts, and changed back', async () => {
    const { folder: first, list: [a] } = await encrypted('runner-moved-back', 'a')
    const before = a!.saved.text
    const syncing = a!.runner.run()
    a!.values.set(SyncSettingKey.folder, testFolder('runner-moved-back-2'))
    expect((await syncing).lastError).toBe('The sync place was changed. Sync again.')
    expect(a!.saved.text).toBe(before)
    a!.values.set(SyncSettingKey.folder, first)
    const path = plant(first, syncFileName(1, 0))
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on', unreadable: 0 })
    expect(existsSync(path)).toBe(false)
  })

  it('stops also when another place of the same name is picked meanwhile', async () => {
    const { list: [a] } = await encrypted('runner-new-same-name', 'a')
    a!.syncs.length = 0
    const making = a!.runner.newCode()
    while (a!.syncs.length === 0) await new Promise((resolve) => setTimeout(resolve))
    // What the phone does when a folder is picked.
    a!.values.set(SyncSettingKey.place, CHANGED_SYNC_PLACE)
    await expect(making).rejects.toThrow('The sync place was changed')
  })

  it('takes over what is readable at another place first', async () => {
    const { list: [a] } = await encrypted('runner-new-place', 'a')
    const { folder, list: [other] } = devices('runner-new-place-2', 'other')
    await other!.runner.run()
    a!.values.set(SyncSettingKey.folder, folder)
    expect(await a!.runner.newCode()).toMatchObject({ encryption: 'on' })
    expect(a!.keys()).toEqual(['from a', 'from other'])
  })

  it('is refused while encryption is off', async () => {
    const { list: [a] } = devices('runner-no-code', 'a')
    await expect(a!.runner.newCode()).rejects.toThrow('not turned on')
  })

  it('is not made by a device whose code was replaced meanwhile', async () => {
    const { list: [a, b] } = await encrypted('runner-replaced', 'a', 'b')
    await a!.runner.newCode()
    expect(await b!.runner.newCode()).toMatchObject({ encryption: 'waiting', notice: 'newCode' })
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on' })
  })
})

describe('reinstalling', () => {
  it('asks a reinstalled device for the code, which any other device shows', async () => {
    const { folder, list: [desktop, phone] } = await encrypted('runner-reinstall', 'desktop', 'phone')
    const again = device(folder, 'desktop again', '')
    expect(await again.runner.run()).toMatchObject({ encryption: 'waiting' })
    expect(await again.runner.enterCode(await phone!.runner.code())).toMatchObject({ encryption: 'on' })
    expect(again.keys()).toEqual(['from desktop', 'from desktop again', 'from phone'])
    await again.runner.removeDevice(desktop!.storage.computerId, false)
    expect(desktop!.files()).toEqual([])
  })
})

describe('another sync place', () => {
  it('takes over what is readable there once, when this device encrypts', async () => {
    const { list: [a] } = await encrypted('runner-place', 'a')
    const { folder, list: [other] } = devices('runner-place-new', 'other')
    await other!.runner.run()
    a!.values.set(SyncSettingKey.folder, folder)
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on', received: 1 })
    expect(a!.keys()).toEqual(['from a', 'from other'])
    expect(readable(a!) || readable(other!)).toBe(false)
  })

  it('sends nothing readable to a place whose devices encrypt', async () => {
    const { folder } = await encrypted('runner-place-encrypted', 'a')
    const { list: [b] } = devices('runner-place-readable', 'b')
    await b!.runner.run()
    b!.values.set(SyncSettingKey.folder, folder)
    expect(await b!.runner.run()).toMatchObject({ encryption: 'waiting' })
    expect(b!.files()).toEqual([])
  })
})

describe('running', () => {
  it('removes a device and shows it no longer, but not while waiting', async () => {
    const { list: [a, b] } = await encrypted('runner-remove', 'a', 'b')
    expect(await a!.runner.removeDevice(b!.storage.computerId, false)).toMatchObject({ devices: [] })
    expect(b!.files()).toEqual([])
    b!.saved.text = undefined
    b!.restart()
    await b!.runner.run()
    await expect(b!.runner.removeDevice(a!.storage.computerId, true)).rejects.toThrow('Enter the sync code first')
    expect(a!.files()).not.toEqual([])
  })

  it('never runs two at once, and an action waits for the sync already running', async () => {
    const { list: [a] } = devices('runner-queue', 'a')
    const [first, second, on] = await Promise.all([a!.runner.run(), a!.runner.run(), a!.runner.turnOn(false)])
    expect(first).toEqual(second)
    expect(on.encryption).toBe('on')
    // The second one is told at once, while the first still runs.
    expect(a!.statuses.map((status) => [status.running, status.changing])).toEqual([[true, false], [true, true], [false, true], [true, true], [false, false]])
  })

  it('never puts the code into the status or an error', async () => {
    const { list: [a, b], code } = await encrypted('runner-secret', 'a', 'b')
    const failure = await b!.runner.enterCode('AAAA-BBBB-CCCC-DDDD').catch((error: unknown) => String(error))
    expect(failure).not.toContain('AAAA')
    expect(JSON.stringify([a!.statuses, b!.statuses])).not.toContain(code)
  })
})

describe('what the status tells about a change of the encryption', () => {
  it('tells it from the first moment until it is done', async () => {
    const { list: [a, b] } = devices('change-told', 'a', 'b')
    const on = a!.runner.turnOn(false)
    expect(a!.statuses.at(-1)).toMatchObject({ changing: true })
    expect(await on).toMatchObject({ changing: false, unfinished: false })
    await b!.runner.run()
    const entering = b!.runner.enterCode(await a!.runner.code())
    expect(b!.statuses.at(-1)).toMatchObject({ encryption: 'waiting', changing: true })
    expect(await entering).toMatchObject({ encryption: 'on', changing: false })
    const off = a!.runner.turnOff(false)
    expect(a!.statuses.at(-1)).toMatchObject({ changing: true })
    await off
    expect(a!.statuses.at(-1)).toMatchObject({ encryption: 'off', changing: false })
  })

  it('no longer tells it once it failed, with the reason until the next sync', async () => {
    const { list: [a, b] } = devices('change-failed', 'a', 'b')
    await a!.runner.turnOn(false)
    await b!.runner.run()
    await expect(b!.runner.enterCode('AAAA-BBBB-CCCC-DDDD')).rejects.toThrow('not the code')
    expect(b!.statuses.at(-1)).toMatchObject({ encryption: 'waiting', changing: false, running: false, unfinished: false, changeError: 'This is not the code of your other devices' })
    expect(await b!.runner.run()).toMatchObject({ changeError: undefined })
    // A text that is no code at all starts nothing.
    b!.statuses.length = 0
    await expect(b!.runner.enterCode('not a code')).rejects.toThrow('16 letters and digits')
    expect(b!.statuses).toEqual([])
  })

  it('tells that it is not finished when it was cut off after the code was saved, until a sync finished it', async () => {
    const { list: [a] } = devices('change-cut', 'a')
    a!.fail = Object.assign(a!.fail, { error: new Error('connection lost'), afterRun: true })
    await expect(a!.runner.turnOn(false)).rejects.toThrow('connection lost')
    expect(a!.statuses.at(-1)).toMatchObject({ encryption: 'on', changing: false, unfinished: true })
    // Also after the app started anew and while the place still cannot be reached.
    a!.restart()
    a!.fail.afterRun = false
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on', unfinished: true })
    a!.fail.error = undefined
    expect(await a!.runner.run()).toMatchObject({ encryption: 'on', unfinished: false })
  })

  it('does not call encryption unfinished when it was being turned off', async () => {
    const { list: [a] } = await encrypted('change-cut-off', 'a')
    a!.fail = Object.assign(a!.fail, { error: new Error('connection lost'), afterRun: true })
    await expect(a!.runner.turnOff(false)).rejects.toThrow('connection lost')
    expect(a!.statuses.at(-1)).toMatchObject({ encryption: 'off', unfinished: false })
  })
})

describe('what is told about a merge', () => {
  it('says whether a file could not be read, damaged or with another code, so nothing counts as gone then', async () => {
    const { folder, list: [a] } = devices('merge-told', 'a')
    await a!.runner.run()
    expect(a!.allRead.at(-1)).toBe(true)
    const path = plant(folder, syncFileName(1, 0))
    await a!.runner.run()
    expect(a!.allRead.at(-1)).toBe(false)
    rmSync(path)
    await a!.runner.turnOn(false)
    expect(a!.allRead.at(-1)).toBe(true)
    const b = device(folder, 'b', '')
    await b.runner.run()
    await b.runner.newCode()
    await a!.runner.run()
    expect(a!.allRead.at(-1)).toBe(false)
  })
})
