import { describe, expect, it } from 'vitest'
import { checkSettingDefinitions } from '../../packages/app-api/src/settings'
import { sectionId } from '../../packages/shell/src/renderer/modules/settings/layout'
import {
  DEBUG_SECTION_ID,
  debugSettings,
  DebugSettingKey,
  loggingBanner,
  loggingAfterWarning,
  loggingSwitchStep,
  LOGGING_WARNING,
  sizeText
} from '../../packages/shell/src/shared/debugSettings'
import { playbackOutcome, syncOutcome } from '../../packages/shell/src/shared/logTexts'
import { allSettingDefinitions } from '../../packages/shell/src/shared/settings'
import type { VideoPlayback } from '../../packages/youtube/src/types'

describe('the Verbose logging setting', () => {
  it('is off until turned on, belongs to this device and is switched in the panel', () => {
    const setting = allSettingDefinitions().find((definition) => definition.key === DebugSettingKey.verboseLogging)
    expect(setting).toMatchObject({ type: 'boolean', default: false, local: true, hidden: true })
    expect(() => checkSettingDefinitions(debugSettings.settings)).not.toThrow()
  })

  it('asks before it turns on, and turns off at once', () => {
    expect(loggingSwitchStep(false, true)).toBe('ask')
    expect(loggingSwitchStep(true, false)).toBe('turnOff')
    expect(loggingSwitchStep(false, false)).toBe('none')
    expect(loggingSwitchStep(true, true)).toBe('none')
  })

  it('turns on only when the warning is confirmed', () => {
    expect(loggingAfterWarning(true)).toBe(true)
    expect(loggingAfterWarning(false)).toBe(false)
  })

  it('warns what is recorded, that it stays on the device, and how to turn it off', () => {
    const warning = LOGGING_WARNING.join(' ')
    expect(warning).toContain('the videos you open')
    expect(warning).toContain('searches')
    expect(warning).toContain('never sends the log anywhere')
    expect(warning).toContain('until you turn it off here')
    expect(warning).toContain('20 MB')
  })
})

describe('loggingBanner', () => {
  const desktop = { folder: 'C:\\data\\logs', canOpenFolder: true, canSave: false }
  const phone = { folder: '', canOpenFolder: false, canSave: true }

  it('shows only while logging is on', () => {
    expect(loggingBanner(false, desktop)).toBeUndefined()
    expect(loggingBanner(false, phone)).toBeUndefined()
    expect(loggingBanner(true, desktop)).toBeDefined()
    expect(loggingBanner(true, phone)).toBeDefined()
  })

  it('links the log folder on the desktop', () => {
    expect(loggingBanner(true, desktop)).toEqual({ folder: 'C:\\data\\logs', save: false })
  })

  it('offers a saved copy on the phone, where no folder can be opened', () => {
    expect(loggingBanner(true, phone)).toEqual({ save: true })
  })

  it('links no folder before its place is known', () => {
    expect(loggingBanner(true, { ...desktop, folder: '' })).toEqual({ save: false })
  })

  it('leads to the Debugging section of the Settings page', () => {
    expect(sectionId(debugSettings.title)).toBe(DEBUG_SECTION_ID)
  })
})

describe('sizeText', () => {
  it('gives a size in bytes, KB or MB', () => {
    expect(sizeText(0)).toBe('0 bytes')
    expect(sizeText(1023)).toBe('1023 bytes')
    expect(sizeText(1536)).toBe('1.5 KB')
    expect(sizeText(5 * 1024 * 1024)).toBe('5.0 MB')
  })
})

describe('log texts', () => {
  it('tells what YouTube answered for a video', () => {
    const playback = { status: 'OK', sabr: {}, isLive: false } as unknown as VideoPlayback
    expect(playbackOutcome(playback)).toBe('status OK, streams given')
    const refused = { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you\'re not a bot', isLive: true } as unknown as VideoPlayback
    expect(playbackOutcome(refused)).toBe('status LOGIN_REQUIRED (Sign in to confirm you\'re not a bot), no streams, live')
  })

  it('tells how a sync ended', () => {
    const status = { mode: 'folder' as const, running: false, sent: 2, received: 3, computers: 2, unreadable: 0, encryption: 'off' as const, asked: false, mayContinue: false, changing: false, unfinished: false, stoppedBy: [], devices: [] }
    expect(syncOutcome(status)).toBe('Sync through folder done: sent 2, received 3, 2 computers, 0 unreadable files')
    expect(syncOutcome({ ...status, lastError: 'The folder is gone' })).toBe('Sync through folder failed: The folder is gone')
  })
})
