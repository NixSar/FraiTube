import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isSafeName, type ModuleSchema, type Storage } from '@fraitube/storage'
import { keyIdOf, openSyncFile, sealSyncFile, type SyncKey } from './encryption'
import { decodeSyncFile, encodeSyncFile, isComputerId, isEncryptedName, isNoticeName, isSyncFileName, MAX_DEVICE_NAME_LENGTH, MAX_SYNC_FILE_BYTES, noticeName, syncFileName, syncFileTime } from './format'
import { isNewer } from './merge'
import { pause } from './pause'
import type { SyncChange, SyncFile, SyncNotice, SyncResult } from './types'

/** Own files kept before they are replaced by one file holding all own records. */
export const MAX_OWN_FILES = 20
/** Longest text of the changes in one file. Even with four bytes for each letter, every device can read that. */
const MAX_CHANGES_LENGTH = 12 * 1024 * 1024
/**
 * Records read or written at once. Everything else gets a turn after each portion. An older SQLite
 * takes 999 values in one statement, and a record has four.
 */
const PORTION = 200
/** Longest text of the records written at once. */
const PORTION_LENGTH = 512 * 1024
/** What a device is called whose name is not known. */
export const NAMELESS_DEVICE = 'Device without a name'

/**
 * The sync module's own tables. sync_versions holds, per record, the version last seen in any computer's
 * sync files and which computer made it; a record whose change time differs is an own change not sent yet.
 * sync_read_files lists the files of other computers already read, and this computer's own files as last
 * written, so one deleted by somebody else is noticed. sync_devices holds the names the
 * other computers gave themselves in their encrypted files, and since when one whose files were deleted
 * has not sent any.
 */
export const syncSchema: ModuleSchema = {
  module: 'sync',
  migrations: [{
    version: 1,
    up: `CREATE TABLE sync_versions (
      tbl TEXT NOT NULL,
      key TEXT NOT NULL,
      changed_at INTEGER NOT NULL,
      computer_id TEXT NOT NULL,
      PRIMARY KEY (tbl, key)
    ) STRICT;
    CREATE TABLE sync_read_files (
      computer_id TEXT NOT NULL,
      name TEXT NOT NULL,
      PRIMARY KEY (computer_id, name)
    ) STRICT;`
  }, {
    version: 2,
    up: `CREATE TABLE sync_devices (
      computer_id TEXT NOT NULL PRIMARY KEY,
      name TEXT,
      waiting_since INTEGER
    ) STRICT;`
  }]
}

/**
 * Forgets what was sent and read, for a sync place that holds nothing of this computer yet. The next
 * run then sends every record and reads every file found there. Records themselves are untouched.
 */
export function resetSyncState(storage: Storage): void {
  storage.db.exec('DELETE FROM sync_versions')
  storage.db.exec('DELETE FROM sync_read_files')
}

export interface SyncEngineOptions {
  storage: Storage
  /** The record tables that sync. Changes for any other table are ignored. */
  tables: readonly string[]
  now?: () => number
  /** Waits until everything written to the database is on the disk. Without it, the database waits after every step as it does elsewhere. */
  waitForDisk?: (() => Promise<void>) | undefined
}

/**
 * A change of how the sync place is kept, in which this computer writes one full copy of all records:
 * - `on`: encryption is turned on. The readable files of the others are taken over.
 * - `off`: it is turned off. The files encrypted with the old key are taken over, and a notice tells it.
 * - `newCode`: the code is replaced. The same, but the copy is encrypted with the new key.
 * - `join`: this computer was given the code, or starts again with a new one. Nothing is taken over.
 */
export type SyncRewriteKind = 'on' | 'off' | 'newCode' | 'join'

export interface SyncRewrite {
  kind: SyncRewriteKind
  /** Goes on although some files cannot be read, and deletes them. What is only in them is lost. */
  evenUnread: boolean
  /**
   * Called once everything was read and before anything is written, with the files that will be deleted,
   * to save the code and that this has begun. Without it, one that was cut off is finished.
   */
  ready?: (toDelete: SyncResult['toDelete']) => Promise<void>
  /** When finishing one that went on with `evenUnread`: the files it was to delete. Only those are given up. */
  accepted?: SyncResult['toDelete']
}

export interface SyncRunOptions {
  /** The key of this computer's sync code. Without it, files are written readable. */
  key?: SyncKey
  /** The key of a code used before. Files with it that still arrive are taken over. */
  oldKey?: SyncKey
  /** What this computer calls itself in its encrypted files. */
  deviceName?: string
  /** Only tells what is in the sync place: nothing is merged or written. */
  lookOnly?: boolean
  /** Fails when no file found has the code of `key`. */
  checkCode?: boolean
  /** The names in the other computers' folders at the sync place, also of files that could not be fetched. */
  listed?: ReadonlyMap<string, readonly string[]>
  rewrite?: SyncRewrite
  /**
   * Takes over the records of another computer and has its files deleted. This fails while some of its
   * files cannot be read, unless `evenUnread` is set; what is in those files is then lost.
   */
  remove?: { id: string; evenUnread: boolean }
}

export interface SyncEngine {
  /** Merges every other computer's files from the root folder and sends own changes into it. */
  run(root: string, options?: SyncRunOptions): Promise<SyncResult>
}

function unreadError(count: number): Error {
  return new Error(`There are ${count} files of that device which this device cannot read`)
}

/** Another computer's folder as found at the start of a run. */
interface FoundDevice {
  id: string
  /** Its sync files, oldest first, also those that could not be fetched. */
  names: string[]
  notices: string[]
}

interface Row {
  key: string
  data: string | null
  changed_at: number
  removed: number
}

interface DeviceRow {
  name: string | null
  /** When the last file was written of a device whose files were deleted. */
  waiting_since: number | null
}

/** Reads a file of a sync folder, unless it is larger than a sync file can be. */
async function readLimited(path: string): Promise<Uint8Array> {
  if ((await stat(path)).size > MAX_SYNC_FILE_BYTES) {
    throw new Error('The sync file is too large')
  }
  return readFile(path)
}

/** The changes in groups that are written at once, each of one table. Those of a table keep their order. */
function portions(changes: readonly SyncChange[]): SyncChange[][] {
  const byTable = new Map<string, SyncChange[]>()
  for (const change of changes) {
    const list = byTable.get(change.table)
    if (list) {
      list.push(change)
    } else {
      byTable.set(change.table, [change])
    }
  }
  const groups: SyncChange[][] = []
  for (const list of byTable.values()) {
    let group: SyncChange[] = []
    let length = 0
    for (const change of list) {
      const size = change.data?.length ?? 0
      if (group.length >= PORTION || (group.length > 0 && length + size > PORTION_LENGTH)) {
        groups.push(group)
        group = []
        length = 0
      }
      group.push(change)
      length += size
    }
    groups.push(group)
  }
  return groups
}

/** As many groups of values as there are rows, each with a place for every column. */
function places(rows: number, columns: number): string {
  return Array<string>(rows).fill(`(${Array<string>(columns).fill('?').join(', ')})`).join(', ')
}

/** Which records: those not sent yet, those this computer sent, or every one. */
type Kind = 'unsent' | 'own' | 'all'

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { storage, waitForDisk } = options
  const db = storage.db
  const own = storage.computerId
  const now = options.now ?? Date.now
  const tables = new Set(options.tables)
  for (const table of tables) {
    if (!isSafeName(table)) {
      throw new Error(`Invalid table name "${table}"`)
    }
  }

  const readFiles = db.prepare('SELECT name FROM sync_read_files WHERE computer_id = ?')
  const markRead = db.prepare('INSERT INTO sync_read_files (computer_id, name) VALUES (?, ?) ON CONFLICT DO NOTHING')
  const forgetRead = db.prepare('DELETE FROM sync_read_files WHERE computer_id = ? AND name = ?')
  const readDevice = db.prepare('SELECT name, waiting_since FROM sync_devices WHERE computer_id = ?')
  const writeName = db.prepare('INSERT INTO sync_devices (computer_id, name) VALUES (?, ?) ON CONFLICT (computer_id) DO UPDATE SET name = excluded.name')
  const writeWaiting = db.prepare('INSERT INTO sync_devices (computer_id, waiting_since) VALUES (?, ?) ON CONFLICT (computer_id) DO UPDATE SET waiting_since = excluded.waiting_since')
  const forgetDevice = db.prepare('DELETE FROM sync_devices WHERE computer_id = ?')
  const writers = db.prepare('SELECT DISTINCT computer_id FROM sync_versions')
  const forgetWriter = db.prepare('DELETE FROM sync_versions WHERE computer_id = ?')

  /** What follows FROM for the records of a kind in a table, and the values it takes. */
  function records(table: string, kind: Kind): { from: string; values: string[] } {
    switch (kind) {
      case 'unsent': return {
        from: `${table} r LEFT JOIN sync_versions v ON v.tbl = ? AND v.key = r.key WHERE (v.changed_at IS NULL OR v.changed_at != r.changed_at)`,
        values: [table]
      }
      case 'own': return {
        from: `${table} r JOIN sync_versions v ON v.tbl = ? AND v.key = r.key AND v.changed_at = r.changed_at AND v.computer_id = ? WHERE 1 = 1`,
        values: [table, own]
      }
      case 'all': return { from: `${table} r WHERE 1 = 1`, values: [] }
    }
  }

  function transaction(work: () => void): void {
    db.exec('BEGIN IMMEDIATE')
    try {
      work()
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function toChange(table: string, row: Row): SyncChange {
    return { table, key: row.key, data: row.removed === 1 ? null : row.data, changedAt: row.changed_at, removed: row.removed === 1 }
  }

  function count(kind: Kind): number {
    let total = 0
    for (const table of tables) {
      const { from, values } = records(table, kind)
      total += (db.prepare(`SELECT COUNT(*) AS total FROM ${from}`).get(...values) as { total: number }).total
    }
    return total
  }

  /**
   * The records of a kind, oldest change first. They are read in portions, so a record the user changes
   * meanwhile can be in here twice, the newer change last. A change always gets a later time than the
   * record had, so none is passed over that was not read.
   */
  async function collect(kind: Kind): Promise<SyncChange[]> {
    const changes: SyncChange[] = []
    for (const table of tables) {
      const { from, values } = records(table, kind)
      const next = db.prepare(
        `SELECT r.key, r.data, r.changed_at, r.removed FROM ${from} AND (r.changed_at, r.key) > (?, ?)
         ORDER BY r.changed_at, r.key LIMIT ${PORTION}`
      )
      let rows: Row[]
      let after: Pick<Row, 'changed_at' | 'key'> = { changed_at: Number.MIN_SAFE_INTEGER, key: '' }
      do {
        rows = next.all(...values, after.changed_at, after.key) as unknown as Row[]
        changes.push(...rows.map((row) => toChange(table, row)))
        after = rows.at(-1) ?? after
        await pause()
      } while (rows.length === PORTION)
    }
    return changes
  }

  /** Notes which computer made these changes of one table. */
  function writeVersions(table: string, changes: readonly SyncChange[], computerId: string): void {
    db.prepare(
      `INSERT INTO sync_versions (tbl, key, changed_at, computer_id) VALUES ${places(changes.length, 4)}
       ON CONFLICT (tbl, key) DO UPDATE SET changed_at = excluded.changed_at, computer_id = excluded.computer_id`
    ).run(...changes.flatMap((change) => [table, change.key, change.changedAt, computerId]))
  }

  /**
   * Notes that these records are in this computer's own files, as of the times they were collected with.
   * Cut off in between, the rest counts as not sent and is sent again.
   */
  async function markSent(changes: readonly SyncChange[]): Promise<void> {
    for (const portion of portions(changes)) {
      transaction(() => writeVersions(portion[0]!.table, portion, own))
      await pause()
    }
  }

  /** Writes a file under a temporary name and then renames it, so no computer ever reads half a file. */
  async function writeOwnFile(folder: string, content: Pick<SyncFile, 'changes' | 'notice'>, key: SyncKey | undefined, givenName: string | undefined): Promise<string> {
    const deviceName = givenName?.trim().slice(0, MAX_DEVICE_NAME_LENGTH)
    const createdAt = now()
    const nameAt = (sequence: number): string => content.notice ? noticeName(createdAt, sequence) : syncFileName(createdAt, sequence, key !== undefined)
    const existing = new Set(await readdir(folder))
    let sequence = 0
    while (existing.has(nameAt(sequence))) {
      sequence++
    }
    const name = nameAt(sequence)
    const file: SyncFile = { format: 'fraitube-sync', version: 1, computerId: own, createdAt, ...content }
    const temporary = join(folder, `${name}.tmp`)
    await writeFile(temporary, key ? await sealSyncFile({ ...file, ...(deviceName ? { deviceName } : {}) }, name, key) : await encodeSyncFile(file))
    await rename(temporary, join(folder, name))
    return name
  }

  /** Writes changes into as many files as keep each one small enough to be read, and at least one. */
  async function writeChanges(folder: string, changes: readonly SyncChange[], options: SyncRunOptions): Promise<void> {
    // No other computer may get a change that a power cut could still take from this one.
    await waitForDisk?.()
    let part: SyncChange[] = []
    let size = 0
    for (const change of changes) {
      const length = change.key.length + (change.data?.length ?? 0)
      if (part.length > 0 && size + length > MAX_CHANGES_LENGTH) {
        await writeOwnFile(folder, { changes: part }, options.key, options.deviceName)
        part = []
        size = 0
      }
      part.push(change)
      size += length
    }
    await writeOwnFile(folder, { changes: part }, options.key, options.deviceName)
  }

  /** The key ID of each encrypted file read so far, so a file is not read again only to see its code. */
  const keyIds = new Map<string, string>()

  /** The ID of the key a file is locked with. Undefined while it is still arriving, damaged or not there. */
  async function keyIdIn(folder: string, name: string): Promise<string | undefined> {
    const path = join(folder, name)
    let id = keyIds.get(path)
    if (id === undefined) {
      id = await readLimited(path).then(keyIdOf, () => undefined)
      if (id !== undefined) {
        keyIds.set(path, id)
      }
    }
    return id
  }

  async function ownSyncFiles(folder: string): Promise<string[]> {
    return (await readdir(folder)).filter(isSyncFileName).sort()
  }

  /** Remembers which own files there are. */
  async function noteOwnFiles(folder: string): Promise<void> {
    const names = await ownSyncFiles(folder)
    transaction(() => {
      for (const { name } of readFiles.all(own) as { name: string }[]) {
        forgetRead.run(own, name)
      }
      for (const name of names) {
        markRead.run(own, name)
      }
    })
  }

  async function deleteOwn(folder: string, names: readonly string[]): Promise<void> {
    for (const name of names) {
      await rm(join(folder, name), { force: true })
    }
  }

  async function send(folder: string, options: SyncRunOptions): Promise<number> {
    const { key } = options
    const before = await ownSyncFiles(folder)
    const changes = await collect('unsent')
    // Own files that are gone were deleted by a device that did not know better, so everything in them is
    // sent again. A computer with nothing to send writes one encrypted file too, which tells the others
    // that it has the code.
    let outdated = (readFiles.all(own) as { name: string }[]).some(({ name }) => !before.includes(name))
    outdated ||= before.length === 0 && (key !== undefined ? changes.length === 0 || count('own') > 0 : count('own') > 0)
    for (const name of before) {
      outdated ||= isEncryptedName(name) ? !key || await keyIdIn(folder, name) !== key.id : key !== undefined
    }
    if (changes.length > 0) {
      await writeChanges(folder, changes, options)
      await markSent(changes)
    }
    // Many small files are replaced by one copy of all own records. It is written before they are deleted.
    const files = await ownSyncFiles(folder)
    if (outdated || files.length > MAX_OWN_FILES) {
      await writeChanges(folder, await collect('own'), options)
      await deleteOwn(folder, files)
    }
    await noteOwnFiles(folder)
    return changes.length
  }

  /** Writes all records there are as this computer's own, in place of the files it had. */
  async function sendAll(folder: string, options: SyncRunOptions, kind: SyncRewriteKind): Promise<number> {
    const { oldKey } = options
    if (oldKey && (kind === 'off' || kind === 'newCode')) {
      const told = await Promise.all((await readdir(folder)).filter(isNoticeName).map((name) => keyIdIn(folder, name)))
      if (!told.includes(oldKey.id)) {
        await writeOwnFile(folder, { notice: kind, changes: [] }, oldKey, options.deviceName)
      }
    }
    const before = await ownSyncFiles(folder)
    const sent = count('unsent')
    const changes = await collect('all')
    await writeChanges(folder, changes, options)
    await markSent(changes)
    await deleteOwn(folder, before)
    await noteOwnFiles(folder)
    return sent
  }

  /** The other computers' folders and the names of what is in them. */
  async function look(root: string, listed: SyncRunOptions['listed']): Promise<FoundDevice[]> {
    const found = new Map<string, Set<string>>()
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        found.set(entry.name, new Set(await readdir(join(root, entry.name))))
      }
    }
    for (const [id, names] of listed ?? []) {
      found.set(id, new Set([...found.get(id) ?? [], ...names]))
    }
    return [...found].filter(([id]) => isComputerId(id) && id !== own)
      .map(([id, names]) => ({ id, names: [...names].filter(isSyncFileName).sort(), notices: [...names].filter(isNoticeName).sort() }))
  }

  /** Throws when no file has the code of the key. */
  async function confirmCode(root: string, key: SyncKey, found: readonly FoundDevice[]): Promise<void> {
    for (const { id, names } of [...found, { id: own, names: await ownSyncFiles(join(root, own)) }]) {
      const folder = join(root, id)
      for (const name of names.filter(isEncryptedName).reverse()) {
        if (await keyIdIn(folder, name) !== key.id) {
          continue
        }
        try {
          await openSyncFile(await readLimited(join(folder, name)), id, name, key, now())
          return
        } catch {
          // Another file may still show that the code is right.
        }
      }
    }
    throw new Error('This is not the code of your other devices')
  }

  /**
   * What another computer tells about the code of the key. Only a computer that has the code can write a
   * notice that opens with it. A new code outweighs that encryption was turned off.
   */
  async function noticeAbout(root: string, key: SyncKey, found: readonly FoundDevice[]): Promise<SyncNotice | undefined> {
    let told: SyncNotice | undefined
    for (const { id, notices } of found) {
      const folder = join(root, id)
      for (const name of notices) {
        if (await keyIdIn(folder, name) !== key.id) {
          continue
        }
        try {
          const { notice } = await openSyncFile(await readLimited(join(folder, name)), id, name, key, now())
          told = told === 'newCode' ? told : notice ?? told
        } catch {
          // Damaged, or not written by a device with the code.
        }
      }
    }
    return told
  }

  /**
   * Why a computer that writes readable files must not send now. An encrypted file means that the user's
   * other devices encrypt, whatever is in it. Only files with the code used before are no reason: they
   * arrived late, and files the user gave up. While one cannot be told apart yet, nothing is sent either;
   * those are returned by computer ID.
   */
  async function stopReadable(root: string, options: SyncRunOptions, found: readonly FoundDevice[]): Promise<{ code: boolean; unknown: Map<string, string[]> }> {
    const { oldKey, rewrite } = options
    const unknown = new Map<string, string[]>()
    for (const { id, names } of found) {
      for (const name of names.filter(isEncryptedName)) {
        if (rewrite?.accepted?.[id]?.includes(name)) {
          continue
        }
        const keyId = oldKey ? await keyIdIn(join(root, id), name) : undefined
        if (!oldKey || (keyId !== undefined && keyId !== oldKey.id)) {
          return { code: true, unknown }
        }
        if (keyId === undefined) {
          unknown.set(id, [...unknown.get(id) ?? [], name])
        }
      }
    }
    return { code: false, unknown }
  }

  /** Writes those changes of one table that win over what is here, all or none, and adds them to the result. */
  function applyPortion(computerId: string, table: string, changes: readonly SyncChange[], result: SyncResult): void {
    const won = new Map<string, SyncChange>()
    transaction(() => {
      const current = new Map((db.prepare(
        `SELECT r.key, r.changed_at, v.computer_id FROM ${table} r
         LEFT JOIN sync_versions v ON v.tbl = ? AND v.key = r.key AND v.changed_at = r.changed_at
         WHERE r.key IN ${places(1, changes.length)}`
      ).all(table, ...changes.map(({ key }) => key)) as { key: string; changed_at: number; computer_id: string | null }[])
        // A record whose version is not known was changed here.
        .map((row) => [row.key, { changedAt: row.changed_at, computerId: row.computer_id ?? own }]))
      for (const change of changes) {
        const version = { changedAt: change.changedAt, computerId }
        if (isNewer(version, current.get(change.key))) {
          current.set(change.key, version)
          won.set(change.key, change)
        }
      }
      if (won.size > 0) {
        const winners = [...won.values()]
        db.prepare(
          `INSERT INTO ${table} (key, data, changed_at, removed) VALUES ${places(winners.length, 4)}
           ON CONFLICT (key) DO UPDATE SET data = excluded.data, changed_at = excluded.changed_at, removed = excluded.removed`
        ).run(...winners.flatMap((change) => [change.key, change.removed ? null : change.data, change.changedAt, change.removed ? 1 : 0]))
        writeVersions(table, winners, computerId)
      }
    })
    if (won.size > 0) {
      result.received += won.size
      const keys = result.changedKeys[table] ??= []
      for (const key of won.keys()) {
        keys.push(key)
      }
    }
  }

  /** Merges the changes of a file in portions. What a cut-off one left is merged again without effect. */
  async function apply(computerId: string, changes: readonly SyncChange[], result: SyncResult): Promise<void> {
    for (const portion of portions(changes.filter(({ table }) => tables.has(table)))) {
      applyPortion(computerId, portion[0]!.table, portion, result)
      await pause()
    }
  }

  function deviceRow(id: string): DeviceRow | undefined {
    return readDevice.get(id) as unknown as DeviceRow | undefined
  }

  /** Adds a computer to the result, unless it has no files and was not told to wait. */
  async function show(root: string, { id, names }: FoundDevice, options: SyncRunOptions, unread: number, result: SyncResult): Promise<void> {
    const row = deviceRow(id)
    const left = names.filter((name) => !result.toDelete[id]?.includes(name))
    const newest = left.at(-1)
    const lastAt = newest === undefined ? row?.waiting_since ?? undefined : syncFileTime(newest)
    if (lastAt === undefined) {
      return
    }
    const key = options.key ?? options.oldKey
    const keyId = newest !== undefined && isEncryptedName(newest) ? await keyIdIn(join(root, id), newest) : undefined
    const readHere = newest !== undefined && (!isEncryptedName(newest) || (key !== undefined && (keyId === undefined || keyId === key.id)))
    result.devices.push({
      id,
      ...(row?.name ? { name: row.name } : {}),
      state: newest === undefined ? 'waiting' : readHere ? 'read' : 'otherCode',
      lastAt,
      unread
    })
  }

  /** Merges the files of one computer that were not read yet. Returns how many could not be read, of those that matter for a rewrite. */
  async function receive(root: string, device: FoundDevice, options: SyncRunOptions, result: SyncResult): Promise<number> {
    const { id, names } = device
    const { key, oldKey, rewrite } = options
    const folder = join(root, id)
    const read = new Set((readFiles.all(id) as { name: string }[]).map((row) => row.name))
    const toDelete: string[] = []
    /** True for a file that is given up although it cannot be read. */
    const givenUp = (name: string): boolean => rewrite?.evenUnread === true && (!rewrite.accepted || rewrite.accepted[id]?.includes(name) === true)
    let unread = 0
    let missing = 0
    for (const name of names) {
      const encrypted = isEncryptedName(name)
      if (!encrypted && key && rewrite?.kind !== 'on') {
        // Every device here encrypts, so a readable file is from one that does not know yet, or from
        // somebody else. That device keeps its records and sends them once it has the code.
        toDelete.push(name)
        continue
      }
      if (!encrypted && rewrite?.kind === 'off') {
        // Readable already, so it stays and is read by the next sync.
        continue
      }
      const keyId = encrypted ? await keyIdIn(folder, name) : undefined
      const fits = [key, oldKey].find((one) => one !== undefined && one.id === keyId)
      /** True for a file in the form the sync place no longer has. */
      const leaves = encrypted ? fits !== undefined && fits === oldKey : rewrite?.kind === 'on'
      const matters = rewrite?.kind === (encrypted ? 'off' : 'on')
      if (!read.has(name)) {
        try {
          if (encrypted && !fits) {
            if (keyId === undefined) {
              throw new Error('Not a sync file yet')
            }
            unread++
            if (matters) {
              missing++
              if (givenUp(name)) {
                toDelete.push(name)
              }
            }
            continue
          }
          const content = await readLimited(join(folder, name))
          const file = fits ? await openSyncFile(content, id, name, fits, now()) : await decodeSyncFile(content, now())
          if (file.computerId !== id) {
            throw new Error('The file belongs to another computer')
          }
          await apply(id, file.changes, result)
          // Only now that all of its changes are in.
          transaction(() => {
            markRead.run(id, name)
            if (file.deviceName) {
              writeName.run(id, file.deviceName)
            }
            if (leaves) {
              // The file is deleted, so its records have to go out with this computer's own.
              forgetWriter.run(id)
            }
          })
        } catch {
          // A file still arriving or damaged is read again on the next run.
          unread++
          result.unreadable++
          if (matters) {
            missing++
            if (givenUp(name)) {
              toDelete.push(name)
            }
          }
          continue
        }
      }
      if (leaves) {
        toDelete.push(name)
      }
    }
    // Files the other computer replaced no longer need to be remembered.
    const present = new Set(names)
    for (const name of read) {
      if (!present.has(name)) {
        forgetRead.run(id, name)
      }
    }
    if (toDelete.length > 0) {
      result.toDelete[id] = toDelete
    }
    await show(root, device, options, unread, result)
    return missing
  }

  /** Remembers the devices whose files are all deleted now, so the user is told to open FraiTube there. */
  function rememberWaiting(found: readonly FoundDevice[], result: SyncResult): void {
    transaction(() => {
      for (const { id, names } of found) {
        const left = names.length - (result.toDelete[id]?.length ?? 0)
        const newest = names.at(-1)
        if (left > 0) {
          if (deviceRow(id)?.waiting_since) {
            writeWaiting.run(id, null)
          }
        } else if (newest !== undefined) {
          writeWaiting.run(id, syncFileTime(newest))
          const shown = result.devices.find((device) => device.id === id)
          if (!shown) {
            const name = deviceRow(id)?.name
            result.devices.push({ id, ...(name ? { name } : {}), state: 'waiting', lastAt: syncFileTime(newest), unread: 0 })
          }
        }
      }
    })
  }

  /**
   * Counts the records of every computer that is gone as unsent ones of this computer. Records are kept
   * only in the files of the computer that made them, so without this they would be gone from the sync place.
   */
  function takeOver(present: ReadonlySet<string>): void {
    transaction(() => {
      for (const { computer_id: id } of writers.all() as { computer_id: string }[]) {
        if (id !== own && !present.has(id)) {
          forgetWriter.run(id)
        }
      }
    })
  }

  /** Has the files of a removed computer deleted once its records are this computer's. */
  function removeDevice(remove: { id: string; evenUnread: boolean }, found: readonly FoundDevice[], result: SyncResult): void {
    const shown = result.devices.find(({ id }) => id === remove.id)
    if (shown && shown.unread > 0 && !remove.evenUnread) {
      throw unreadError(shown.unread)
    }
    result.devices = result.devices.filter(({ id }) => id !== remove.id)
    takeOver(new Set(result.devices.filter(({ state }) => state !== 'waiting').map(({ id }) => id)))
    const names = found.find(({ id }) => id === remove.id)?.names ?? []
    if (names.length > 0) {
      result.toDelete[remove.id] = names
    }
  }

  return {
    async run(root, options = {}) {
      if (!waitForDisk) {
        return merge(root, options)
      }
      // One wait before an own file is written and one at the end take the place of one after every
      // portion. The last comes before any file of another computer is deleted. When a wait fails,
      // the run fails too.
      db.exec('PRAGMA synchronous = NORMAL')
      try {
        return await merge(root, options)
      } finally {
        db.exec('PRAGMA synchronous = FULL')
        await waitForDisk()
      }
    }
  }

  async function merge(root: string, options: SyncRunOptions): Promise<SyncResult> {
    const { key, remove, rewrite } = options
    if (remove && (!isComputerId(remove.id) || remove.id === own)) {
      throw new Error('That device cannot be removed')
    }
    const folder = join(root, own)
    await mkdir(folder, { recursive: true })
    const found = await look(root, options.listed)
    const result: SyncResult = {
      sent: 0,
      received: 0,
      computers: found.length,
      unreadable: 0,
      changedKeys: {},
      devices: [],
      encrypted: found.some(({ names }) => names.some(isEncryptedName)),
      toDelete: {}
    }
    if (key && options.checkCode) {
      await confirmCode(root, key, found)
    }
    let unknown = new Map<string, string[]>()
    const notice = key && await noticeAbout(root, key, found)
    if (notice) {
      result.notice = notice
      result.stopped = 'notice'
    } else if (!key && !(rewrite?.kind === 'off' && rewrite.ready)) {
      const reason = await stopReadable(root, options, found)
      unknown = reason.unknown
      const others = [...unknown.keys()].some((id) => id !== remove?.id)
      if (reason.code) {
        result.stopped = 'code'
      } else if (others) {
        result.stopped = 'unread'
      }
    }
    if (result.stopped || options.lookOnly) {
      for (const device of found) {
        const damaged = unknown.get(device.id)?.length ?? 0
        result.unreadable += damaged
        await show(root, device, options, damaged, result)
      }
      const given = remove && unknown.get(remove.id)
      if (result.stopped === 'unread' && remove && given) {
        // Another device has damaged files too, so nothing is sent. Those of this one are cleared
        // all the same, or neither device could ever be removed.
        if (!remove.evenUnread) {
          throw unreadError(given.length)
        }
        delete result.stopped
        result.deleteOnly = true
        result.toDelete[remove.id] = given
        const { names = [] } = found.find(({ id }) => id === remove.id) ?? {}
        result.devices = result.devices.filter(({ id }) => id !== remove.id || given.length < names.length)
          .map((device) => device.id === remove.id ? { ...device, unread: 0 } : device)
        if (given.length === names.length) {
          // Its records are in no file any more, so they go out with this computer's next ones.
          forgetWriter.run(remove.id)
          forgetDevice.run(remove.id)
        }
      }
      return result
    }

    const missing: string[] = []
    for (const device of found) {
      if (await receive(root, device, options, result) > 0) {
        missing.push(deviceRow(device.id)?.name ?? NAMELESS_DEVICE)
      }
    }
    if (rewrite) {
      if (rewrite.ready && missing.length > 0 && !rewrite.evenUnread) {
        return { ...result, stopped: 'unread', stoppedBy: missing, toDelete: {} }
      }
      if (remove) {
        removeDevice(remove, found, result)
      }
      await rewrite.ready?.(result.toDelete)
      result.sent = await sendAll(folder, options, rewrite.kind)
    } else {
      if (remove) {
        removeDevice(remove, found, result)
      }
      result.sent = await send(folder, options)
    }
    rememberWaiting(found, result)
    if (remove) {
      result.devices = result.devices.filter(({ id }) => id !== remove.id)
      forgetDevice.run(remove.id)
    }
    return result
  }
}
