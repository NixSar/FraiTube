import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'

/** Whether a file has the size and SHA-256 GitHub lists for it; false when it is missing or cannot be read. */
export async function matchesFile(path: string, size: number, sha256: string): Promise<boolean> {
  try {
    if ((await stat(path)).size !== size) {
      return false
    }
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) {
      hash.update(chunk as Buffer)
    }
    return hash.digest('hex') === sha256
  } catch {
    return false
  }
}
