import { describe, expect, it } from 'vitest'
import { createUpdateService, FILE_GONE, phoneSettingKey, type UpdateServiceOptions } from '../../packages/android-web/src/updates'
import { SettingKey } from '../../packages/shell/src/shared/settings'

const DIGEST = 'a'.repeat(64)

function release(version: string): Record<string, unknown> {
  return {
    tag_name: `v${version}`,
    html_url: `https://github.com/NixSar/FraiTube/releases/tag/v${version}`,
    draft: false,
    prerelease: false,
    assets: [{
      name: `FraiTube-${version}.apk`,
      browser_download_url: `https://github.com/NixSar/FraiTube/releases/download/v${version}/FraiTube-${version}.apk`,
      size: 1000,
      digest: `sha256:${DIGEST}`
    }]
  }
}

interface Fakes {
  values: Map<string, unknown>
  asked: string[]
  saved: string[]
  installed: number
  notified: string[]
  requested: string[]
}

function service(overrides: Partial<UpdateServiceOptions> = {}, settings: [string, unknown][] = []) {
  const fakes: Fakes = { values: new Map(settings), asked: [], saved: [], installed: 0, notified: [], requested: [] }
  const updates = createUpdateService({
    version: '1.0.0',
    settings: {
      get: (key) => fakes.values.get(key),
      set: (key, value) => {
        fakes.values.set(key, value)
        return value
      }
    },
    fetch: async (input) => {
      fakes.requested.push(String(input))
      return new Response(JSON.stringify(release('1.1.0')), { status: 200 })
    },
    confirm: async (_title, message) => {
      fakes.asked.push(message)
      return true
    },
    saveFile: async (file, onProgress) => {
      onProgress(file.size)
      fakes.saved.push(file.name)
    },
    installFile: async () => {
      fakes.installed++
    },
    notify: (version) => {
      fakes.notified.push(version)
    },
    isVisible: () => false,
    announceState: () => undefined,
    announceDownload: () => undefined,
    ...overrides
  })
  return { updates, fakes }
}

describe('the phone\'s update setting', () => {
  it('reads and writes the phone\'s own setting in place of the synced one', () => {
    expect(phoneSettingKey(SettingKey.checkUpdates)).toBe(SettingKey.checkUpdatesPhone)
    expect(phoneSettingKey(SettingKey.theme)).toBe(SettingKey.theme)
  })
})

describe('the update check on start', () => {
  it('asks GitHub nothing while the phone\'s setting has never been turned on', async () => {
    const { updates, fakes } = service()
    await updates.checkOnStart()
    expect(fakes.requested).toEqual([])
  })

  it('ignores the synced setting of the computers', async () => {
    const { updates, fakes } = service({}, [[SettingKey.checkUpdates, true]])
    await updates.checkOnStart()
    expect(fakes.requested).toEqual([])
  })

  it('checks once the phone\'s setting is on, and shows a notification for a newer version', async () => {
    const { updates, fakes } = service({}, [[SettingKey.checkUpdatesPhone, true]])
    await updates.checkOnStart()
    expect(fakes.requested).toEqual(['https://api.github.com/repos/NixSar/FraiTube/releases/latest'])
    expect(updates.state()).toMatchObject({ status: 'available', latest: { version: '1.1.0', file: { name: 'FraiTube-1.1.0.apk' } } })
    expect(fakes.notified).toEqual(['1.1.0'])
  })

  it('shows no notification for a version whose banner was dismissed', async () => {
    const { updates, fakes } = service({}, [[SettingKey.checkUpdatesPhone, true], [SettingKey.dismissedUpdate, '1.1.0']])
    await updates.checkOnStart()
    expect(fakes.notified).toEqual([])
  })

  it('shows no notification while FraiTube is on screen, where the banner tells of the newer version', async () => {
    const { updates, fakes } = service({ isVisible: () => true }, [[SettingKey.checkUpdatesPhone, true]])
    await updates.checkOnStart()
    expect(updates.state().status).toBe('available')
    expect(fakes.notified).toEqual([])
  })

  it('shows no notification when the phone has the latest version', async () => {
    const { updates, fakes } = service({ version: '1.1.0' }, [[SettingKey.checkUpdatesPhone, true]])
    await updates.checkOnStart()
    expect(updates.state().status).toBe('current')
    expect(fakes.notified).toEqual([])
  })
})

describe('the update check', () => {
  it('reports what GitHub answered when it fails', async () => {
    const { updates } = service({ fetch: async () => new Response('', { status: 403 }) })
    expect(await updates.check()).toMatchObject({ status: 'failed', error: 'GitHub answered 403' })
  })
})

describe('the download', () => {
  it('asks once that updates from GitHub skip F-Droid\'s checks', async () => {
    const { updates, fakes } = service()
    await updates.check()
    expect(await updates.startDownload()).toMatchObject({ status: 'done', version: '1.1.0', received: 1000, total: 1000, action: 'install' })
    expect(fakes.asked).toEqual(['Updates from GitHub skip F-Droid\'s checks. Download from GitHub?'])
    expect(fakes.values.get(SettingKey.githubUpdatesAccepted)).toBe(true)
    expect(fakes.saved).toEqual(['FraiTube-1.1.0.apk'])

    await updates.startDownload()
    expect(fakes.asked).toHaveLength(1)
  })

  it('downloads nothing when the question is declined', async () => {
    const { updates, fakes } = service({ confirm: async () => false })
    await updates.check()
    expect((await updates.startDownload()).status).toBe('idle')
    expect(fakes.saved).toEqual([])
    expect(fakes.values.get(SettingKey.githubUpdatesAccepted)).toBeUndefined()
  })

  it('reports why the file was refused', async () => {
    const { updates } = service({
      saveFile: async () => {
        throw new Error('The downloaded file does not match the checksum GitHub lists, so it was deleted')
      }
    }, [[SettingKey.githubUpdatesAccepted, true]])
    await updates.check()
    expect(await updates.startDownload()).toMatchObject({
      status: 'failed',
      error: 'The downloaded file does not match the checksum GitHub lists, so it was deleted'
    })
  })

  it('refuses a download before a newer version was found', async () => {
    const { updates } = service()
    await expect(updates.startDownload()).rejects.toThrow('No update to download')
  })
})

describe('the install', () => {
  it('hands the downloaded file to Android only once it is downloaded', async () => {
    const { updates, fakes } = service({}, [[SettingKey.githubUpdatesAccepted, true]])
    await expect(updates.install()).rejects.toThrow('Request refused')
    await updates.check()
    await updates.startDownload()
    await updates.install()
    expect(fakes.installed).toBe(1)
  })

  it('offers the download again when Android cleared the downloaded file', async () => {
    const { updates, fakes } = service({
      installFile: async () => {
        throw new Error(FILE_GONE)
      }
    }, [[SettingKey.githubUpdatesAccepted, true]])
    await updates.check()
    await updates.startDownload()
    await updates.install()
    expect(updates.download()).toMatchObject({ status: 'failed', error: 'The downloaded file is gone, download it again' })

    expect(await updates.startDownload()).toMatchObject({ status: 'done' })
    expect(fakes.saved).toHaveLength(2)
  })

  it('passes on any other reason the install failed', async () => {
    const { updates } = service({
      installFile: async () => {
        throw new Error('The install was canceled')
      }
    }, [[SettingKey.githubUpdatesAccepted, true]])
    await updates.check()
    await updates.startDownload()
    await expect(updates.install()).rejects.toThrow('The install was canceled')
    expect(updates.download().status).toBe('done')
  })
})
