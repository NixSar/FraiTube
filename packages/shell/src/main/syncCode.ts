import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { SyncCodeStore } from './syncRunner'
import type { SystemEncryption } from './webdavPassword'

/**
 * Keeps the sync code in a file of its own, encrypted by the system. It is not in the database, so it
 * is in no backup and never syncs. Where the system offers no encryption the code is kept only until
 * the app ends, and has to be entered again after the next start.
 */
export function createSyncCodeStore(file: string, encryption: SystemEncryption): SyncCodeStore {
  let held: string | undefined
  return {
    async set(text) {
      if (encryption.isAvailable()) {
        // Written under another name first, so an app ended meanwhile keeps the code saved before.
        await writeFile(`${file}.tmp`, encryption.encrypt(text))
        await rename(`${file}.tmp`, file)
      } else {
        await rm(file, { force: true })
      }
      held = text
    },
    async get() {
      if (held === undefined) {
        try {
          held = encryption.decrypt(await readFile(file))
        } catch {
          // No code saved, a file from another user or computer, or a damaged one.
        }
      }
      return held
    }
  }
}
