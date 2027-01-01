import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Storage } from '../../packages/storage/src/index'
import { createSyncEngine, encodeSyncFile, syncFileName, type SyncChange, type SyncEngine } from '../../packages/sync/src/index'
import { cleanUp, computer, testFolder } from './helpers'

afterEach(cleanUp)

const OTHER = '00000000-0000-4000-8000-000000000001'

interface Watched {
  engine: SyncEngine
  /** Every call of the database, in order. */
  calls: string[]
  /** Called before each statement runs, to do something in between or to fail. */
  before: { run?: (sql: string) => void }
}

/** An engine whose database calls are noted. */
function watched(storage: Storage, wait?: (calls: string[]) => Promise<void>): Watched {
  const calls: string[] = []
  const before: Watched['before'] = {}
  const note = (sql: string): void => {
    calls.push(sql)
    before.run?.(sql)
  }
  const db = {
    exec(sql: string) {
      note(sql)
      storage.db.exec(sql)
    },
    prepare(sql: string) {
      const statement = storage.db.prepare(sql)
      const noted = (work: 'run' | 'get' | 'all') => (...params: never[]): unknown => {
        note(sql)
        return statement[work](...params)
      }
      return { run: noted('run'), get: noted('get'), all: noted('all') }
    }
  }
  const engine = createSyncEngine({ storage: { ...storage, db: db as unknown as Storage['db'] }, tables: ['items'], now: () => 5_000_000, waitForDisk: wait && (() => wait(calls)) })
  return { engine, calls, before }
}

function changes(count: number, changedAt = 1000): SyncChange[] {
  return Array.from({ length: count }, (_, index) => ({
    table: 'items', key: `key ${String(index).padStart(5, '0')}`, data: JSON.stringify(index), changedAt: changedAt + index, removed: false
  }))
}

async function plant(root: string, sent: SyncChange[], name = syncFileName(2000, 0)): Promise<void> {
  mkdirSync(join(root, OTHER), { recursive: true })
  writeFileSync(join(root, OTHER, name), await encodeSyncFile({ format: 'fraitube-sync', version: 1, computerId: OTHER, createdAt: 2000, changes: sent }))
}

/** The most database calls made before other work got a turn, and whether a transaction was open at one. */
async function turnsDuring(storage: Storage, calls: string[], work: Promise<unknown>): Promise<{ most: number; inTransaction: boolean }> {
  let running = true
  let most = 0
  let before = calls.length
  let inTransaction = false
  const tick = (): void => {
    if (!running) return
    most = Math.max(most, calls.length - before)
    before = calls.length
    inTransaction ||= storage.db.isTransaction
    setImmediate(tick)
  }
  setImmediate(tick)
  await work
  running = false
  return { most, inTransaction }
}

describe('a large amount of records', () => {
  it('is merged and sent with few database calls', async () => {
    const folder = testFolder('few-calls')
    const root = join(folder, 'root')
    await plant(root, changes(3000))
    const { storage } = computer(folder)
    const { engine, calls } = watched(storage)
    expect(await engine.run(root)).toMatchObject({ received: 3000, sent: 0 })
    expect(storage.records('items').list()).toHaveLength(3000)
    expect(calls.length).toBeLessThan(200)

    calls.length = 0
    expect(await engine.run(root, { rewrite: { kind: 'off', evenUnread: false, ready: async () => undefined } })).toMatchObject({ sent: 0 })
    expect(calls.length).toBeLessThan(200)
  })

  it('leaves turns to everything else, never in the middle of a transaction', async () => {
    const folder = testFolder('turns')
    const root = join(folder, 'root')
    await plant(root, changes(3000))
    const { storage } = computer(folder)
    const { engine, calls } = watched(storage)
    const received = await turnsDuring(storage, calls, engine.run(root))
    expect(received.inTransaction).toBe(false)
    expect(received.most).toBeLessThan(20)
    const sent = await turnsDuring(storage, calls, engine.run(root, { rewrite: { kind: 'off', evenUnread: false, ready: async () => undefined } }))
    expect(sent.inTransaction).toBe(false)
    expect(sent.most).toBeLessThan(20)
  })

  it('counts a file as read only after its last portion, and keeps each portion whole', async () => {
    const folder = testFolder('cut')
    const root = join(folder, 'root')
    await plant(root, changes(1000))
    const { storage } = computer(folder)
    const { engine, before } = watched(storage)
    let writes = 0
    before.run = (sql) => {
      if (sql.includes('INSERT INTO sync_versions') && ++writes === 3) throw new Error('cut off')
    }
    const first = await engine.run(root)
    expect(first.unreadable).toBe(1)
    const kept = storage.records('items').list().length
    expect(kept).toBeGreaterThan(0)
    expect(kept).toBeLessThan(1000)
    // What is kept is told, and is known to be from the other device.
    expect(first.received).toBe(kept)
    expect(first.changedKeys['items']).toHaveLength(kept)
    expect(first.sent).toBe(0)

    before.run = undefined
    expect(await engine.run(root)).toMatchObject({ unreadable: 0, received: 1000 - kept, sent: 0 })
    expect(storage.records('items').list()).toHaveLength(1000)
  })

  it('takes the newest of several changes of one record in a file, in whatever order', async () => {
    const folder = testFolder('twice')
    const root = join(folder, 'root')
    const change = (data: string, changedAt: number): SyncChange => ({ table: 'items', key: 'x', data, changedAt, removed: false })
    await plant(root, [change('1', 10), change('3', 30), change('2', 20)])
    const { storage, engine } = computer(folder)
    expect(await engine.run(root)).toMatchObject({ received: 1, changedKeys: { items: ['x'] } })
    expect(storage.records('items').changesSince(0)).toMatchObject([{ value: 3, changedAt: 30 }])
  })

  it('sends what the user changes meanwhile with this sync or the next', async () => {
    const folder = testFolder('meanwhile')
    const root = join(folder, 'root')
    const a = computer(folder)
    // In one transaction, because each one waits for the disk.
    a.storage.db.exec('BEGIN')
    for (let index = 0; index < 1000; index++) {
      a.setTime(1000 + index)
      a.storage.records('items').put(`key ${index}`, 'first')
    }
    a.storage.db.exec('COMMIT')
    a.setTime(9000)
    const { engine, before } = watched(a.storage)
    let reads = 0
    before.run = (sql) => {
      // After a portion was read, a record in it and one in a later portion change.
      if (sql.startsWith('SELECT') && sql.includes('ORDER BY r.changed_at') && ++reads === 2) {
        a.storage.records('items').put('key 0', 'second')
        a.storage.records('items').put('key 999', 'second')
      }
    }
    await engine.run(root)
    before.run = undefined
    await engine.run(root)
    const b = computer(folder)
    await b.engine.run(root)
    expect(b.storage.records('items').list()).toHaveLength(1000)
    expect(b.storage.records('items').get('key 0')).toBe('second')
    expect(b.storage.records('items').get('key 999')).toBe('second')
  })
})

describe('the wait for the disk', () => {
  function expectKept(storage: Storage, calls: string[]): void {
    expect(calls[0]).toBe('PRAGMA synchronous = NORMAL')
    // From then on every change waits by itself again, and the wait covers all before it.
    expect(calls.slice(-2)).toEqual(['PRAGMA synchronous = FULL', 'wait'])
    expect(storage.db.prepare('PRAGMA synchronous').get()).toEqual({ synchronous: 2 })
  }

  it('comes once at the end of a run, before files of others may be deleted', async () => {
    const folder = testFolder('disk')
    const root = join(folder, 'root')
    await plant(root, changes(500))
    const { storage } = computer(folder)
    const { engine, calls } = watched(storage, async (noted) => void noted.push('wait'))
    await engine.run(root, { rewrite: { kind: 'on', evenUnread: false, ready: async () => undefined } })
    expectKept(storage, calls)
  })

  it('comes also before an own file is written, so no other device gets what a power cut could take from this one', async () => {
    const folder = testFolder('disk-own')
    const root = join(folder, 'root')
    const { storage } = computer(folder)
    storage.records('items').put('one', 1)
    const own = join(root, storage.computerId)
    const files: number[] = []
    const { engine, calls } = watched(storage, async (noted) => {
      noted.push('wait')
      files.push(existsSync(own) ? readdirSync(own).length : 0)
    })
    await engine.run(root)
    expect(files).toEqual([0, 1])
    await engine.run(root, { rewrite: { kind: 'off', evenUnread: false, ready: async () => undefined } })
    expect(files).toEqual([0, 1, 1, 1])
    // All that goes into the file was read before the wait.
    const reads = calls.map((call, index) => call.includes('ORDER BY r.changed_at') ? index : -1)
    expect(Math.max(...reads)).toBeLessThan(calls.lastIndexOf('wait', calls.length - 2))
    // A wait that fails leaves no own file behind.
    const other = computer(folder).storage
    other.records('items').put('two', 2)
    await expect(watched(other, () => Promise.reject(new Error('disk full'))).engine.run(root)).rejects.toThrow('disk full')
    expect(readdirSync(join(root, other.computerId))).toEqual([])
  })

  it('comes also after a run that failed', async () => {
    const folder = testFolder('disk-failed')
    const root = join(folder, 'root')
    await plant(root, changes(5))
    const { storage } = computer(folder)
    const { engine, calls } = watched(storage, async (noted) => void noted.push('wait'))
    await expect(engine.run(root, { rewrite: { kind: 'on', evenUnread: false, ready: () => Promise.reject(new Error('not saved')) } })).rejects.toThrow('not saved')
    expectKept(storage, calls)
  })

  it('fails the run when it fails, so nothing is deleted', async () => {
    const folder = testFolder('disk-full')
    const { storage } = computer(folder)
    const { engine } = watched(storage, () => Promise.reject(new Error('disk full')))
    await expect(engine.run(join(folder, 'root'))).rejects.toThrow('disk full')
  })

  it('stays as it is where there is no way to wait at the end', async () => {
    const folder = testFolder('disk-phone')
    const { storage } = computer(folder)
    const { engine, calls } = watched(storage)
    await engine.run(join(folder, 'root'))
    expect(calls.some((call) => call.startsWith('PRAGMA'))).toBe(false)
  })
})
