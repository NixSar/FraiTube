import { describe, expect, it } from 'vitest'
import { drawQr } from '../../packages/shell/src/renderer/modules/sync/qrDraw'
import { readQr } from '../../packages/shell/src/renderer/modules/sync/qrRead'
import { sectionId } from '../../packages/shell/src/renderer/modules/settings/layout'
import { deviceNote, encryptionBanner, removalWarning, SYNC_SECTION_ID, unreadWarning, waitingText } from '../../packages/shell/src/shared/syncEncryption'
import { syncSettings, type SyncStatus } from '../../packages/shell/src/shared/syncSettings'
import { readSyncCode, SYNC_CODE_PREFIX } from '../../packages/sync/src/code'
import type { SyncDevice } from '../../packages/sync/src/types'

const status: SyncStatus = {
  mode: 'folder', running: false, lastSyncAt: 1, sent: 0, received: 0, computers: 0, unreadable: 0,
  encryption: 'off', asked: false, mayContinue: false, changing: false, unfinished: false, stoppedBy: [], devices: []
}
const device: SyncDevice = { id: 'x', state: 'read', lastAt: 1, unread: 0 }

describe('the encryption banner', () => {
  it('offers encryption once a sync has worked, until it is answered', () => {
    expect(encryptionBanner(status, true, false)).toBe('offer')
    expect(encryptionBanner(status, true, true)).toBeUndefined()
    expect(encryptionBanner({ ...status, asked: true }, true, false)).toBeUndefined()
    expect(encryptionBanner({ ...status, encryption: 'on' }, true, false)).toBeUndefined()
    expect(encryptionBanner({ ...status, lastSyncAt: undefined }, true, false)).toBeUndefined()
    expect(encryptionBanner({ ...status, lastError: 'Choose a sync folder' }, true, false)).toBeUndefined()
    expect(encryptionBanner(undefined, true, false)).toBeUndefined()
  })

  it('asks for the code whenever it is needed, but never while sync is off', () => {
    const waiting: SyncStatus = { ...status, encryption: 'waiting', lastSyncAt: undefined }
    expect(encryptionBanner(waiting, true, true)).toBe('code')
    expect(encryptionBanner({ ...waiting, notice: 'newCode', mayContinue: true }, true, true)).toBe('code')
    expect(encryptionBanner(waiting, false, false)).toBeUndefined()
  })

  it('asks a new device to choose, and whether to continue once encryption was turned off elsewhere', () => {
    expect(encryptionBanner({ ...status, encryption: 'ask' }, true, true)).toBe('choose')
    expect(encryptionBanner({ ...status, encryption: 'waiting', notice: 'off', mayContinue: true }, true, true)).toBe('continue')
    // A device that lost its own code was told nothing, so it is asked for the code.
    expect(encryptionBanner({ ...status, encryption: 'waiting', mayContinue: true }, true, true)).toBe('code')
    // Not while encrypted files are left.
    expect(encryptionBanner({ ...status, encryption: 'waiting', notice: 'off' }, true, true)).toBe('code')
  })

  it('asks nothing while the answer is carried out, and tells of a change that was cut off', () => {
    const on: SyncStatus = { ...status, encryption: 'on', unfinished: true }
    for (const one of [status, on, { ...status, encryption: 'ask' as const }, { ...status, encryption: 'waiting' as const }]) {
      expect(encryptionBanner(one, true, false)).toBeDefined()
      expect(encryptionBanner({ ...one, changing: true }, true, false)).toBeUndefined()
    }
    expect(encryptionBanner(on, true, true)).toBe('unfinished')
    expect(encryptionBanner({ ...on, lastError: 'not reachable' }, true, true)).toBe('unfinished')
    expect(encryptionBanner({ ...on, encryption: 'waiting' }, true, true)).toBe('code')
  })

  it('goes with what the settings say about waiting', () => {
    const waiting: SyncStatus = { ...status, encryption: 'waiting' }
    expect(waitingText(waiting)).toContain('until you enter the code')
    expect(waitingText({ ...waiting, notice: 'newCode' })).toContain('replaced')
    expect(waitingText({ ...waiting, notice: 'off', mayContinue: true })).toContain('Encryption was turned off on another device. Continue without encryption?')
    expect(waitingText({ ...waiting, notice: 'off' })).not.toContain('Continue without')
  })

  it('leads to the Sync section', () => {
    expect(SYNC_SECTION_ID).toBe(sectionId(syncSettings.title))
  })
})

describe('the device list', () => {
  it('names what is wrong with a device', () => {
    expect(deviceNote(device, 'on')).toBe('')
    expect(deviceNote({ ...device, state: 'waiting' }, 'on')).toBe('Update FraiTube there and enter the code.')
    expect(deviceNote({ ...device, state: 'waiting' }, 'off')).toContain('without encryption')
    expect(deviceNote({ ...device, state: 'otherCode' }, 'on')).toContain('another code')
    expect(deviceNote({ ...device, state: 'otherCode' }, 'waiting')).toBe('')
    expect(unreadWarning(['Desk', 'Phone'])).toContain('Desk, Phone')
  })

  it('warns of files that would be lost with a device', () => {
    expect(removalWarning(device)).not.toContain('lost')
    expect(removalWarning({ ...device, unread: 3 })).toContain('3 of its files cannot be read here')
  })
})

describe('the QR code', () => {
  it('drawn on one device reads back as the code on another', () => {
    const code = 'K7QF-M2XD-9TRW-HB4N'
    const { size, path } = drawQr(SYNC_CODE_PREFIX + code)
    const scale = 6
    const side = size * scale
    const pixels = new Uint8ClampedArray(side * side * 4).fill(255)
    for (const [, x, y] of path.matchAll(/M(\d+) (\d+)/g)) {
      for (let row = 0; row < scale; row++) {
        for (let column = 0; column < scale; column++) {
          const at = ((Number(y) * scale + row) * side + Number(x) * scale + column) * 4
          pixels.fill(0, at, at + 3)
        }
      }
    }
    expect(readSyncCode(readQr(pixels, side, side))).toBe(code)
    expect(readQr(new Uint8ClampedArray(side * side * 4).fill(255), side, side)).toBeUndefined()
  })
})
