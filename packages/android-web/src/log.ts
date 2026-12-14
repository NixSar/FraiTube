import { createAppLog, isLogLevel, type AppLog } from '../../shell/src/shared/log'
import type { AppNative } from './native'

/** How often what the Android side noted is taken into the log, in milliseconds. */
const TAKE_EVENTS_MS = 2000

interface NativeEvent {
  time: number
  level: string
  message: string
}

/** What the phone app's log offers besides writing. */
export interface PhoneLog extends AppLog {
  /** A name for a saved copy of the log, with the day it was saved. */
  copyName(now: Date): string
}

/** A name for a saved copy of the log, for example "fraitube-log-2026-12-14.txt". */
export function logCopyName(now: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  return `fraitube-log-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.txt`
}

/**
 * The phone app's log. Its files are in the app's own storage, reached through the Android side,
 * and what the Android side notes itself, such as the app leaving the front, joins the same file.
 */
export function createPhoneLog(native: AppNative): PhoneLog {
  const log = createAppLog({
    files: {
      size: (name) => native.logSize(name),
      append: (name, text) => native.logAppend(name, text),
      rename: (from, to) => native.logRename(from, to),
      remove: (name) => native.logRemove(name)
    },
    header: () => [
      `FraiTube ${native.version()} on ${native.systemInfo()}`,
      `Web view ${navigator.userAgent}`,
      `Requests carry ${native.userAgent()}`,
      `Language ${navigator.language}, time zone ${Intl.DateTimeFormat().resolvedOptions().timeZone}`
    ]
  })
  let timer: ReturnType<typeof setInterval> | undefined

  function takeEvents(): void {
    let events: NativeEvent[]
    try {
      events = JSON.parse(native.logTakeEvents()) as NativeEvent[]
    } catch {
      return
    }
    for (const event of events) {
      log.write(isLogLevel(event.level) ? event.level : 'info', 'android', String(event.message), new Date(event.time))
    }
  }

  // What is still waiting goes to the file when the app is left, since the page may not come back.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && log.enabled()) {
      takeEvents()
      log.flush()
    }
  })

  return {
    ...log,
    setEnabled(on) {
      // The Android side is told either way, so it drops what it noted while logging is off.
      native.logSetEnabled(on)
      if (on === log.enabled()) {
        return
      }
      if (on) {
        log.setEnabled(true)
        takeEvents()
        timer = setInterval(takeEvents, TAKE_EVENTS_MS)
      } else {
        clearInterval(timer)
        timer = undefined
        log.setEnabled(false)
      }
    },
    copyName: logCopyName
  }
}
