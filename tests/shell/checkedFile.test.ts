import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { matchesFile } from '../../packages/shell/src/main/checkedFile'
import { createUpdateCore } from '../../packages/shell/src/shared/updates'

const folders: string[] = []

async function saved(contents: string): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'fraitube-installer-'))
  folders.push(folder)
  const path = join(folder, 'FraiTube-1.1.0-setup.exe')
  await writeFile(path, contents)
  return path
}

function sha256(contents: string): string {
  return createHash('sha256').update(contents).digest('hex')
}

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

describe('the check of a downloaded installer', () => {
  it('accepts the file GitHub lists', async () => {
    const path = await saved('the real installer')
    expect(await matchesFile(path, 18, sha256('the real installer'))).toBe(true)
  })

  it('refuses a file of the same size whose contents changed', async () => {
    const path = await saved('a changed installer')
    expect(await matchesFile(path, 19, sha256('the right installer'))).toBe(false)
  })

  it('makes a finished download start again once its file was changed to other contents of the same size', async () => {
    const real = 'the real installer'
    const path = await saved('')
    let downloads = 0
    const updates = createUpdateCore({
      version: () => '1.0.0',
      platform: 'win32',
      arch: 'x64',
      action: 'install',
      fetch: async () => new Response(JSON.stringify({
        tag_name: 'v1.1.0',
        html_url: 'https://github.com/NixSar/FraiTube/releases/tag/v1.1.0',
        assets: [{
          name: 'FraiTube-1.1.0-setup.exe',
          browser_download_url: 'https://github.com/NixSar/FraiTube/releases/download/v1.1.0/FraiTube-1.1.0-setup.exe',
          size: real.length,
          digest: `sha256:${sha256(real)}`
        }]
      }), { status: 200 }),
      saveFile: async () => {
        downloads++
        await writeFile(path, real)
      },
      keepsDownload: (file) => matchesFile(path, file.size, file.sha256),
      announceState: () => undefined,
      announceDownload: () => undefined
    })
    await updates.check()
    await updates.startDownload()
    await updates.startDownload()
    expect(downloads).toBe(1)

    await writeFile(path, 'a fake installer!!')
    await updates.startDownload()
    expect(downloads).toBe(2)
  })

  it('refuses a missing file', async () => {
    const path = await saved('the real installer')
    await rm(path)
    expect(await matchesFile(path, 18, sha256('the real installer'))).toBe(false)
  })
})
