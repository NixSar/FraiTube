import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createSyncCodeStore } from '../../packages/shell/src/main/syncCode'
import type { SystemEncryption } from '../../packages/shell/src/main/webdavPassword'
import { TEST_DATA_DIR } from '../paths'

const folders: string[] = []

function newFile(): string {
  const folder = join(TEST_DATA_DIR, 'sync-code', randomUUID())
  mkdirSync(folder, { recursive: true })
  folders.push(folder)
  return join(folder, 'sync-code.bin')
}

/** A stand-in for the system's encryption: it reverses the text, so the file never holds it plainly. */
function encryption(available = true): SystemEncryption {
  return {
    isAvailable: () => available,
    encrypt: (text) => Buffer.from([...text].reverse().join(''), 'utf8'),
    decrypt: (data) => [...data.toString('utf8')].reverse().join('')
  }
}

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
})

describe('the sync code store', () => {
  it('keeps the code encrypted across restarts', async () => {
    const file = newFile()
    await createSyncCodeStore(file, encryption()).set('K7QF')
    expect(readFileSync(file, 'utf8')).not.toContain('K7QF')
    expect(await createSyncCodeStore(file, encryption()).get()).toBe('K7QF')
  })

  it('keeps the code saved before when writing a new one is cut off', async () => {
    const file = newFile()
    await createSyncCodeStore(file, encryption()).set('K7QF')
    // A folder where the new file is written first makes that fail.
    mkdirSync(`${file}.tmp`)
    await expect(createSyncCodeStore(file, encryption()).set('AAAA')).rejects.toThrow()
    expect(await createSyncCodeStore(file, encryption()).get()).toBe('K7QF')
  })

  it('keeps the code only until the app ends where the system cannot encrypt', async () => {
    const file = newFile()
    const store = createSyncCodeStore(file, encryption(false))
    await store.set('K7QF')
    expect(await store.get()).toBe('K7QF')
    expect(() => readFileSync(file)).toThrow()
    expect(await createSyncCodeStore(file, encryption(false)).get()).toBeUndefined()
  })

  it('answers with nothing for a file it cannot read back', async () => {
    const file = newFile()
    expect(await createSyncCodeStore(file, encryption()).get()).toBeUndefined()
    writeFileSync(file, 'x')
    const broken: SystemEncryption = { ...encryption(), decrypt: () => { throw new Error('another user') } }
    expect(await createSyncCodeStore(file, broken).get()).toBeUndefined()
  })
})
