import type { SettingsSection } from '@fraitube/app-api/settings'
import { waySettings } from './waySettings'

export const DebugSettingKey = {
  verboseLogging: 'debug.verboseLogging'
} as const

/**
 * The Debugging section, last on the Settings page. Its switches are part of the section's panel,
 * which asks before logging turns on. The settings belong to this device and never sync.
 */
export const debugSettings: SettingsSection = {
  title: 'Debugging',
  settings: [
    { key: DebugSettingKey.verboseLogging, label: 'Verbose logging', type: 'boolean', default: false, local: true, hidden: true },
    ...waySettings
  ]
}

/** What the user is told before logging turns on. */
export const LOGGING_WARNING = [
  'Verbose logging writes everything FraiTube does into a file on this device: the videos you open, the searches you make, the channels you visit, and every request to YouTube with its answer and timing.',
  'The app never sends the log anywhere. Passwords and playback tokens are left out, but the log shows what you watched and searched for, so read it through before you share it with anyone.',
  'Logging stays on, also after a restart, until you turn it off here. The log holds at most 20 MB.'
]

/**
 * What the switch does when it is set: turning logging on first asks with the warning, turning it
 * off happens at once, and a switch set to what it already is does nothing.
 */
export function loggingSwitchStep(on: boolean, wanted: boolean): 'ask' | 'turnOff' | 'none' {
  if (wanted === on) {
    return 'none'
  }
  return wanted ? 'ask' : 'turnOff'
}

/** Whether logging is on after the warning was answered: only when it was confirmed. */
export function loggingAfterWarning(confirmed: boolean): boolean {
  return confirmed
}

/** The ID of the Debugging section on the Settings page, which the banner's Settings link leads to. */
export const DEBUG_SECTION_ID = 'settings-debugging'

/** What the banner offers besides its text and its Settings link. */
export interface LoggingBannerLinks {
  /** The log folder, where the app can open it for the user. */
  folder?: string
  /** Whether a copy of the log can be saved, where the folder cannot be opened. */
  save: boolean
}

/**
 * The banner above the top bar: shown on every page while logging is on, and only then. The desktop
 * app links the log folder; the phone, whose log no other app can open, offers saving a copy.
 */
export function loggingBanner(on: boolean, app: { folder: string, canOpenFolder: boolean, canSave: boolean }): LoggingBannerLinks | undefined {
  if (!on) {
    return undefined
  }
  return {
    ...(app.canOpenFolder && app.folder !== '' && { folder: app.folder }),
    save: app.canSave
  }
}

/** A size in bytes as short text, for example "1.4 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} bytes`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
