import type { App } from 'vue'
import type { Router } from 'vue-router'
import { DebugSettingKey } from '../shared/debugSettings'
import { errorText, reasonText, type LogLevel } from '../shared/log'
import { settings } from './settings'

/** True while Verbose logging is on. */
export function loggingOn(): boolean {
  return settings[DebugSettingKey.verboseLogging] === true
}

/** Writes one entry to the verbose log. While logging is off nothing leaves the page. */
export function log(level: LogLevel, part: string, message: string): void {
  if (loggingOn()) {
    window.fraitube.log(level, part, message)
  }
}

/** Writes that something failed, with the reason. */
export function logFailure(part: string, what: string, cause: unknown): void {
  log('warn', part, `${what}: ${reasonText(cause)}`)
}

/**
 * Writes every page change and every error of the page that nothing caught. Errors still reach the
 * console as they do without the log.
 */
export function installLogging(app: App, router: Router): void {
  router.afterEach((to, from, failure) => {
    log(failure ? 'warn' : 'info', 'page', `${from.fullPath} -> ${to.fullPath}${failure ? `: ${failure.message}` : ''}`)
  })
  window.addEventListener('error', (event) => {
    log('error', 'page', `Uncaught error\n${errorText(event.error ?? event.message)}`)
  })
  window.addEventListener('unhandledrejection', (event) => {
    log('error', 'page', `Unhandled rejection\n${errorText(event.reason)}`)
  })
  app.config.errorHandler = (cause, _instance, info) => {
    log('error', 'page', `Error in ${info}\n${errorText(cause)}`)
    console.error(cause)
  }
}
