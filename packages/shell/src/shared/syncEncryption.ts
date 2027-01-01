import type { SyncDevice } from '@fraitube/sync/types'
import type { SyncEncryption, SyncStatus } from './syncSettings'

/** The section of the Settings page that holds the sync code. */
export const SYNC_SECTION_ID = 'settings-sync'
/** The part of that section about encryption. The Settings address names it to have it shown, with the code open. */
export const ENCRYPTION_PART_ID = 'sync-encryption'

/**
 * What the banner above the top bar asks about the encryption of sync data, if anything:
 * - `code`: the code of the other devices.
 * - `continue`: whether to go on without encryption, which was turned off elsewhere.
 * - `choose`: whether to encrypt, on a device that sends nothing until that is answered.
 * - `offer`: the same on one that already syncs, until it is answered, also with "Not now".
 * - `unfinished`: nothing; it tells that a change was cut off and goes on with the next sync.
 * Nothing is asked while the answer is being carried out. When that fails, the question is back.
 */
export function encryptionBanner(status: SyncStatus | undefined, syncOn: boolean, asked: boolean): 'code' | 'continue' | 'choose' | 'offer' | 'unfinished' | undefined {
  if (!status || !syncOn || status.changing) {
    return undefined
  }
  if (status.encryption === 'waiting') {
    return status.mayContinue && status.notice === 'off' ? 'continue' : 'code'
  }
  if (status.encryption === 'on' && status.unfinished) {
    return 'unfinished'
  }
  if (status.encryption === 'on' || status.lastSyncAt === undefined || status.lastError !== undefined) {
    return undefined
  }
  return status.encryption === 'ask' ? 'choose' : asked || status.asked ? undefined : 'offer'
}

/** What a device that waits shows about why it does. */
export function waitingText(status: SyncStatus): string {
  if (status.notice === 'newCode') {
    return 'The sync code was replaced on another device. Nothing is sent from here until you enter the new one.'
  }
  if (status.notice === 'off') {
    return status.mayContinue
      ? 'Encryption was turned off on another device. Continue without encryption? The storage provider can then read your sync data.'
      : 'Encryption was turned off on another device, but there are still encrypted files at the sync place. If you turned it on again, enter the new code.'
  }
  return status.mayContinue
    ? 'No encrypted files of your other devices are left at the sync place. Enter their code, or continue without encryption if you turned it off.'
    : 'Your sync data is encrypted. Nothing is sent from here until you enter the code that your other devices show in their Sync settings.'
}

/** What the device list says about a device that needs something done, for a device that is on or off itself. */
export function deviceNote(device: SyncDevice, encryption: SyncEncryption): string {
  if (device.state === 'otherCode' && encryption === 'on') {
    return 'Uses another code. Enter the code of this device there, or its code here.'
  }
  if (device.state === 'waiting') {
    if (encryption === 'on') return 'Update FraiTube there and enter the code.'
    if (encryption === 'off') return 'Open FraiTube there and continue without encryption.'
  }
  return ''
}

/** The question when files could not be read, which stopped turning encryption on or off. */
export function unreadWarning(devices: readonly string[]): string {
  return `Some files of these devices cannot be read: ${devices.join(', ')}. They may still be arriving, so try again later. If you continue now, what is only in those files is lost.`
}

/** What removing a device means, for the question before it. */
export function removalWarning(device: SyncDevice): string {
  const kept = 'What it synced stays on your other devices. Its files are deleted from the sync place.'
  return device.unread > 0
    ? `${kept} ${device.unread} of its files cannot be read here, so what is only in them is lost.`
    : kept
}
