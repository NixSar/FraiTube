import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { IpcChannel } from '../shared/bridge'
import {
  createAppLog,
  errorText,
  isLogEntry,
  isLogFileName,
  LOG_FILE,
  reasonText,
  shortText,
  type AppLog,
  type LogFiles,
  type LogInfo,
  type LogLevel
} from '../shared/log'
import { fromAppWindow } from './appWindow'

function isMissing(cause: unknown): boolean {
  return (cause as NodeJS.ErrnoException).code === 'ENOENT'
}

/** The log's files in a folder on this computer. The folder is made when the first line is written. */
export function logFilesIn(folder: string): LogFiles {
  const path = (name: string): string => {
    if (!isLogFileName(name)) {
      throw new Error('Not a log file')
    }
    return join(folder, name)
  }
  return {
    size(name) {
      try {
        return statSync(path(name)).size
      } catch (cause) {
        if (isMissing(cause)) {
          return 0
        }
        throw cause
      }
    },
    append(name, text) {
      mkdirSync(folder, { recursive: true })
      appendFileSync(path(name), text, 'utf8')
    },
    rename(from, to) {
      try {
        renameSync(path(from), path(to))
      } catch (cause) {
        if (!isMissing(cause)) {
          throw cause
        }
      }
    },
    remove(name) {
      rmSync(path(name), { force: true })
    }
  }
}

/** The desktop app's log, in the "logs" folder of the data folder. */
export function createDesktopLog(folder: string): AppLog {
  return createAppLog({
    files: logFilesIn(folder),
    header: () => [
      `FraiTube ${app.getVersion()} on ${process.platform} ${process.arch}, system ${process.getSystemVersion()}`,
      `Electron ${process.versions.electron}, Chromium ${process.versions.chrome}, Node ${process.versions.node}`,
      `Language ${app.getLocale()}, time zone ${Intl.DateTimeFormat().resolvedOptions().timeZone}`
    ],
    // The user's name is part of the home folder's path, which stack traces and file paths carry.
    replace: [[homedir(), '~']]
  })
}

/** Channels whose requests are written with what was asked: they name videos, channels and searches, never a secret. */
const DESCRIBED = /^(youtube|sponsorblock|pip|history|favorites|playlists|subscriptions|search-history):/
/** Channels left out: each request to YouTube is written where it is made, and the log does not log itself. */
const SILENT = new Set<string>([IpcChannel.fetch, IpcChannel.logInfo, IpcChannel.deleteLog])

/**
 * From here on every request a page makes of the main process is written with how long it took, or
 * why it failed. Call before the handlers are registered. While the log is off the handlers run untouched.
 */
export function logIpcRequests(log: AppLog): void {
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => {
    if (SILENT.has(channel)) {
      handle(channel, listener)
      return
    }
    handle(channel, async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<unknown> => {
      if (!log.enabled()) {
        return listener(event, ...args) as unknown
      }
      const asked = channel === IpcChannel.setSetting
        ? ` ${shortText(args[0])}`
        : DESCRIBED.test(channel) && args.length > 0 ? ` ${shortText(args)}` : ''
      const started = Date.now()
      try {
        const result: unknown = await listener(event, ...args)
        log.write('debug', 'ipc', `${channel}${asked}: done in ${Date.now() - started} ms`)
        return result
      } catch (cause) {
        log.write('warn', 'ipc', `${channel}${asked}: failed after ${Date.now() - started} ms: ${reasonText(cause)}`)
        throw cause
      }
    })
  }
}

/** Writes the main process's own trouble and the app's coming and going. */
export function logAppEvents(log: AppLog): void {
  // Looking on changes nothing about what the app does with the error.
  process.on('uncaughtExceptionMonitor', (cause) => {
    log.write('error', 'main', `Uncaught error\n${errorText(cause)}`)
  })
  process.on('unhandledRejection', (cause) => {
    log.write('error', 'main', `Unhandled rejection\n${errorText(cause)}`)
    console.error(cause)
  })
  app.on('render-process-gone', (_event, contents, details) => {
    log.write('error', 'main', `A page's process ended: ${details.reason}, exit code ${details.exitCode}, at ${contents.getURL().split('#')[1] ?? ''}`)
  })
  app.on('child-process-gone', (_event, details) => {
    log.write('error', 'main', `A helper process ended: ${details.type}${details.name ? ` ${details.name}` : ''}, ${details.reason}, exit code ${details.exitCode}`)
  })
  app.on('browser-window-created', (_event, window) => {
    log.write('info', 'main', `Window ${window.id} opened`)
    window.on('closed', () => log.write('info', 'main', `Window ${window.id} closed`))
    window.on('unresponsive', () => log.write('warn', 'main', `Window ${window.id} stopped answering`))
    window.on('responsive', () => log.write('info', 'main', `Window ${window.id} answers again`))
  })
  // Quitting is asked more than once when it waits for a last sync; the log says it once.
  app.once('before-quit', () => log.write('info', 'main', 'The app is quitting'))
  app.on('will-quit', () => log.flush())
}

/** Lets the pages write to the log and the Settings page show, open and delete it. */
export function registerLogHandlers(log: AppLog, folder: string): void {
  ipcMain.on(IpcChannel.log, (event, level: unknown, part: unknown, message: unknown) => {
    if (fromAppWindow(event) && isLogEntry(level, part, message)) {
      log.write(level as LogLevel, part as string, message as string)
    }
  })

  ipcMain.handle(IpcChannel.logInfo, (event): LogInfo => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    return { folder, file: LOG_FILE, bytes: log.bytes() }
  })

  ipcMain.on(IpcChannel.openLogFolder, (event) => {
    if (fromAppWindow(event)) {
      log.flush()
      mkdirSync(folder, { recursive: true })
      void shell.openPath(folder)
    }
  })

  ipcMain.handle(IpcChannel.deleteLog, (event) => {
    if (!fromAppWindow(event)) {
      throw new Error('Request refused')
    }
    log.remove()
  })
}
