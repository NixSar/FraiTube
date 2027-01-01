import { open } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'

/**
 * Waits, outside the main thread, until everything the database wrote so far is on the disk. All of it
 * is in the log file next to the database, or was already waited for when it was moved from there.
 * Undefined for a database that keeps no such log. The database file itself must never be opened for
 * this: closing it again would take away the database's locks on Linux.
 */
export function diskWait(db: DatabaseSync): (() => Promise<void>) | undefined {
  const file = db.location()
  const { journal_mode: mode } = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }
  if (file === null || mode !== 'wal') {
    return undefined
  }
  return async () => {
    const log = await open(`${file}-wal`, 'r+')
    try {
      await log.sync()
    } finally {
      await log.close()
    }
  }
}
