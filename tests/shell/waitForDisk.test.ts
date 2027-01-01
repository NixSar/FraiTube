import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { diskWait } from '../../packages/shell/src/main/waitForDisk'
import { cleanUp, computer, testFolder } from '../sync/helpers'

afterEach(cleanUp)

describe('waiting for the disk', () => {
  it('waits for the log of the database, which goes on working', async () => {
    const { storage } = computer(testFolder('disk-wait'))
    const wait = diskWait(storage.db)
    storage.records('items').put('one', 1)
    await expect(wait?.()).resolves.toBeUndefined()
    storage.records('items').put('two', 2)
    expect(storage.records('items').list()).toHaveLength(2)
  })

  it('fails when it cannot wait', async () => {
    const db = new DatabaseSync(join(testFolder('disk-wait-gone'), 'gone.db'))
    db.exec('PRAGMA journal_mode = WAL')
    const wait = diskWait(db)
    // Closing the database removes its log.
    db.close()
    await expect(wait?.()).rejects.toThrow()
  })

  it('is not there for a database without a log', () => {
    const memory = new DatabaseSync(':memory:')
    expect(diskWait(memory)).toBeUndefined()
    memory.close()
    const plain = new DatabaseSync(join(testFolder('disk-wait-none'), 'plain.db'))
    expect(diskWait(plain)).toBeUndefined()
    plain.close()
  })
})
