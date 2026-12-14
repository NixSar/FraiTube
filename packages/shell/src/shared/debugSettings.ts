import type { SettingsSection } from '@fraitube/app-api/settings'

export const DebugSettingKey = {
  verboseLogging: 'debug.verboseLogging'
} as const

/**
 * The Debugging section, last on the Settings page. Its switch is part of the section's panel, which
 * asks before logging turns on. The setting belongs to this device and never syncs.
 */
export const debugSettings: SettingsSection = {
  title: 'Debugging',
  settings: [
    { key: DebugSettingKey.verboseLogging, label: 'Verbose logging', type: 'boolean', default: false, local: true, hidden: true }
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
