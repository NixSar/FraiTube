import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPhoneLog, logCopyName } from '../../packages/android-web/src/log'
import type { AppNative } from '../../packages/android-web/src/native'
import { LOG_FILE } from '../../packages/shell/src/shared/log'

/** The Android side's log calls, with the files and the notes kept in memory. */
function fakeNative() {
  const files = new Map<string, string>()
  const state = { enabled: undefined as boolean | undefined, notes: [] as { time: number; level: string; message: string }[] }
  const native = {
    version: () => '1.2.3',
    systemInfo: () => 'Android 16 (SDK 36), Test Phone',
    userAgent: () => 'Mozilla/5.0 Chrome/140',
    logSize: (name: string) => (files.get(name) ?? '').length,
    logAppend(name: string, text: string) {
      files.set(name, (files.get(name) ?? '') + text)
    },
    logRename(from: string, to: string) {
      const moved = files.get(from)
      if (moved !== undefined) {
        files.set(to, moved)
        files.delete(from)
      }
    },
    logRemove(name: string) {
      files.delete(name)
    },
    logSetEnabled(on: boolean) {
      state.enabled = on
    },
    logTakeEvents() {
      const taken = JSON.stringify(state.notes)
      state.notes = []
      return taken
    }
  } as unknown as AppNative
  return { native, files, state }
}

describe('logCopyName', () => {
  it('names a saved copy by the day', () => {
    expect(logCopyName(new Date(2026, 11, 4, 9, 5))).toBe('fraitube-log-2026-12-04.txt')
  })
})

describe('createPhoneLog', () => {
  let hide: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    const page = {
      visibilityState: 'visible',
      addEventListener(_name: string, listener: () => void) {
        hide = () => {
          page.visibilityState = 'hidden'
          listener()
        }
      }
    }
    vi.stubGlobal('document', page)
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 wv', language: 'en-US' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('writes nothing while it is off, and tells the Android side so', () => {
    const { native, files, state } = fakeNative()
    const log = createPhoneLog(native)
    log.setEnabled(false)
    log.write('info', 'player', 'Starting')
    vi.advanceTimersByTime(10_000)
    expect(state.enabled).toBe(false)
    expect(files.size).toBe(0)
  })

  it('starts the file with the app, the phone and the web view', () => {
    const { native, files, state } = fakeNative()
    const log = createPhoneLog(native)
    log.setEnabled(true)
    log.flush()
    expect(state.enabled).toBe(true)
    const text = files.get(LOG_FILE) ?? ''
    expect(text).toContain('Verbose logging is on\n    FraiTube 1.2.3 on Android 16 (SDK 36), Test Phone\n    Web view Mozilla/5.0 wv\n')
  })

  it('takes what the Android side noted into the same file, at the time it happened', () => {
    const { native, files, state } = fakeNative()
    const log = createPhoneLog(native)
    log.setEnabled(true)
    state.notes.push({ time: Date.parse('2026-12-14T09:04:00.000Z'), level: 'error', message: 'The page\'s process crashed' })
    state.notes.push({ time: Date.parse('2026-12-14T09:04:01.000Z'), level: 'odd', message: 'The app left the front' })
    vi.advanceTimersByTime(2000)
    log.flush()
    const text = files.get(LOG_FILE) ?? ''
    expect(text).toContain('2026-12-14T09:04:00.000Z ERROR [android] The page\'s process crashed\n')
    expect(text).toContain('2026-12-14T09:04:01.000Z INFO  [android] The app left the front\n')
    expect(state.notes).toEqual([])
  })

  it('writes what waits when the app is left', () => {
    const { native, files, state } = fakeNative()
    const log = createPhoneLog(native)
    log.setEnabled(true)
    log.write('debug', 'net', 'GET https://www.youtube.com/ -> 200')
    state.notes.push({ time: Date.parse('2026-12-14T09:04:00.000Z'), level: 'info', message: 'The app left the front' })
    hide()
    const text = files.get(LOG_FILE) ?? ''
    expect(text).toContain('[net] GET https://www.youtube.com/ -> 200\n')
    expect(text).toContain('[android] The app left the front\n')
  })

  it('stops taking notes when turned off', () => {
    const { native, files, state } = fakeNative()
    const log = createPhoneLog(native)
    log.setEnabled(true)
    log.setEnabled(false)
    const written = files.get(LOG_FILE)
    state.notes.push({ time: 1, level: 'info', message: 'Not written' })
    vi.advanceTimersByTime(10_000)
    expect(state.enabled).toBe(false)
    expect(files.get(LOG_FILE)).toBe(written)
    expect(written?.endsWith('[log] Verbose logging is turned off\n')).toBe(true)
  })
})
