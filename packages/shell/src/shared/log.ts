/**
 * The verbose log: plain text files the app writes on this device while Verbose logging is on, for
 * finding out what went wrong. Both apps write it through this code, each with its own way to reach files.
 */

export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const
export type LogLevel = typeof LOG_LEVELS[number]

/** The file being written. */
export const LOG_FILE = 'fraitube.log'
/** The file rolls over once it holds this much. */
export const MAX_LOG_BYTES = 5 * 1024 * 1024
/** How many rolled-over files are kept. */
export const KEPT_OLD_LOGS = 3
/** Longest message of one entry, in characters; the rest is cut. */
export const MAX_LOG_MESSAGE_LENGTH = 8000
/** Longest name of the part of the app an entry comes from. */
export const MAX_LOG_PART_LENGTH = 40
/** How long written lines wait before they go to the file together, in milliseconds. */
export const LOG_FLUSH_MS = 1000

/** What stands in the log in place of a secret. */
export const CUT = '[cut]'

/** A rolled-over file: 1 is the newest. */
export function oldLogFile(number: number): string {
  return `fraitube.${number}.log`
}

/** Every file the log can have, the one being written first, then the rolled-over ones from the newest. */
export function logFileNames(): string[] {
  return [LOG_FILE, ...Array.from({ length: KEPT_OLD_LOGS }, (_unused, index) => oldLogFile(index + 1))]
}

export function isLogFileName(value: unknown): value is string {
  return typeof value === 'string' && logFileNames().includes(value)
}

/** The files of the log, as each app reaches them. Names are those of `logFileNames`. */
export interface LogFiles {
  /** The size in bytes, 0 for a file that does not exist. */
  size(name: string): number
  /** Adds text to the end of a file, creating it when needed. */
  append(name: string, text: string): void
  /** Renames a file, replacing one already under the new name. Nothing happens when the file does not exist. */
  rename(from: string, to: string): void
  /** Deletes a file. Nothing happens when it does not exist. */
  remove(name: string): void
}

/** What the Settings page shows about the log. */
export interface LogInfo {
  /** The folder the log is in, or an empty text where the user cannot open it. */
  folder: string
  /** The name of the file being written. */
  file: string
  /** How much every file of the log holds together, in bytes. */
  bytes: number
}

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && (LOG_LEVELS as readonly string[]).includes(value)
}

/** An entry a page asks to have written: a known level, a short part name and a text. */
export function isLogEntry(level: unknown, part: unknown, message: unknown): boolean {
  return isLogLevel(level) &&
    typeof part === 'string' && /^[a-z][a-z0-9-]*$/.test(part) && part.length <= MAX_LOG_PART_LENGTH &&
    typeof message === 'string'
}

/** Parts of an address that say nothing about who asks, and stay readable in the log. */
const KEPT_PARAMETERS = new Set([
  'v', 'list', 'q', 'search_query', 'itag', 'mime', 'range', 'rn', 'rbuf', 'sq', 'index', 't', 'hl', 'gl',
  'lang', 'tlang', 'fmt', 'kind', 'client', 'ds', 'prettyprint', 'alt', 'alr', 'categories', 'actiontypes'
])

/** Headers and fields whose value never reaches the log. */
const SECRET_FIELDS = /(?<![\w-])(authorization|set-cookie|cookie|password|passwd|x-goog-visitor-id|visitordata|potoken|po_token|pot|sig|lsig|signature)\b("?\s*[:=]\s*"?)((?:(?:basic|bearer|digest)\s+)?[^\s"',;&]+)/gi

/** An address parameter: its name, and its value up to the next parameter or the end of the address. */
const PARAMETER = /([?&])([A-Za-z0-9_.~-]+)=([^&#\s"'<>]*)/g

/** A long run of letters, digits, dashes and underscores, as tokens and keys are written. */
const LONG_TOKEN = /[A-Za-z0-9_-]{40,}(?:%3D|=)*/g

/**
 * A text with its secrets cut out: the values of address parameters other than the plain ones, the
 * values of secret headers and fields, and any long token. `replace` swaps further texts, for example
 * the user's home folder.
 */
export function redact(text: string, replace: readonly (readonly [from: string, to: string])[] = []): string {
  let safe = text
  for (const [from, to] of replace) {
    if (from) {
      safe = safe.split(from).join(to)
    }
  }
  return safe
    .replace(SECRET_FIELDS, (_match, name: string, between: string) => `${name}${between}${CUT}`)
    .replace(PARAMETER, (match, mark: string, name: string, value: string) =>
      KEPT_PARAMETERS.has(name.toLowerCase()) || value === '' ? match : `${mark}${name}=${CUT}`)
    .replace(LONG_TOKEN, CUT)
}

/** One entry as its lines in the file: the time, the level, the part and the message, with further lines of the message indented. */
export function formatLogLine(time: Date, level: LogLevel, part: string, message: string): string {
  const text = message.length > MAX_LOG_MESSAGE_LENGTH ? `${message.slice(0, MAX_LOG_MESSAGE_LENGTH)} [shortened]` : message
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  return `${time.toISOString()} ${level.toUpperCase().padEnd(5)} [${part}] ${lines.join('\n    ')}\n`
}

/** What went wrong, as text: an error's name, message and stack, or the value itself. */
export function errorText(cause: unknown): string {
  if (cause instanceof Error) {
    const head = `${cause.name}: ${cause.message}`
    return cause.stack ? (cause.stack.startsWith(head) ? cause.stack : `${head}\n${cause.stack}`) : head
  }
  return typeof cause === 'string' ? cause : JSON.stringify(cause) ?? String(cause)
}

/** Only an error's message, for a line that says why something failed. */
export function reasonText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export interface AppLog {
  /** True while entries are written. */
  enabled(): boolean
  /** Turns the log on, which writes the session's first lines, or off, which writes a last line. */
  setEnabled(on: boolean): void
  /** Writes one entry, at the given time when it happened earlier. Nothing happens while the log is off. */
  write(level: LogLevel, part: string, message: string, time?: Date): void
  /** Sends the lines still waiting to the file. */
  flush(): void
  /** Deletes every file of the log. A log that is on starts a new file with the session's first lines. */
  remove(): void
  /** How much every file of the log holds together, in bytes. */
  bytes(): number
}

export interface AppLogOptions {
  files: LogFiles
  /** The session's first lines: the app's version, the system it runs on and the like. */
  header: () => string[]
  /** Further texts swapped in every entry, for example the user's home folder. */
  replace?: readonly (readonly [from: string, to: string])[]
  now?: () => Date
  /** How long lines wait before they go to the file together; 0 writes each at once. */
  flushMs?: number
  maxBytes?: number
}

const encoder = new TextEncoder()

/**
 * The log of one app. While it is off it writes nothing and keeps nothing. Lines wait a moment and go
 * to the file together; errors go at once. A full file rolls over, and the oldest one is deleted.
 * A file that cannot be written never stops the app: the lines are dropped.
 */
export function createAppLog(options: AppLogOptions): AppLog {
  const { files } = options
  const now = options.now ?? (() => new Date())
  const flushMs = options.flushMs ?? LOG_FLUSH_MS
  const maxBytes = options.maxBytes ?? MAX_LOG_BYTES
  let on = false
  let waiting: string[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The size of the file being written, known once it was looked at. */
  let size: number | undefined

  function roll(): void {
    files.remove(oldLogFile(KEPT_OLD_LOGS))
    for (let number = KEPT_OLD_LOGS - 1; number >= 1; number--) {
      files.rename(oldLogFile(number), oldLogFile(number + 1))
    }
    files.rename(LOG_FILE, oldLogFile(1))
    size = 0
  }

  function flush(): void {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (waiting.length === 0) {
      return
    }
    const text = waiting.join('')
    waiting = []
    try {
      size ??= files.size(LOG_FILE)
      const bytes = encoder.encode(text).length
      if (size > 0 && size + bytes > maxBytes) {
        roll()
      }
      files.append(LOG_FILE, text)
      size += bytes
    } catch {
      // The file cannot be written; its size is looked at again before the next lines.
      size = undefined
    }
  }

  function add(level: LogLevel, part: string, message: string, time = now()): void {
    waiting.push(formatLogLine(time, level, part, redact(message, options.replace)))
    if (flushMs <= 0 || level === 'error') {
      flush()
    } else {
      timer ??= setTimeout(flush, flushMs)
    }
  }

  function start(): void {
    add('info', 'log', ['Verbose logging is on', ...options.header()].join('\n'))
  }

  return {
    enabled: () => on,
    setEnabled(next) {
      if (next === on) {
        return
      }
      if (next) {
        on = true
        start()
      } else {
        add('info', 'log', 'Verbose logging is turned off')
        flush()
        on = false
      }
    },
    write(level, part, message, time) {
      if (on) {
        add(level, part, message, time)
      }
    },
    flush,
    remove() {
      waiting = []
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      try {
        for (const name of logFileNames()) {
          files.remove(name)
        }
      } finally {
        size = undefined
      }
      if (on) {
        start()
        flush()
      }
    },
    bytes() {
      flush()
      try {
        return logFileNames().reduce((total, name) => total + files.size(name), 0)
      } catch {
        return 0
      }
    }
  }
}

/** What the rest of the app needs of the log to write to it. */
export type LogWriter = Pick<AppLog, 'enabled' | 'write'>

/**
 * Runs a piece of work and writes how it went: that it was done and how long it took, or why it
 * failed. `result` adds what came of it. While the log is off the work runs untouched.
 */
export async function logged<Result>(log: LogWriter, part: string, what: string, work: () => Promise<Result>, result?: (value: Result) => string): Promise<Result> {
  if (!log.enabled()) {
    return work()
  }
  const started = Date.now()
  try {
    const value = await work()
    const outcome = result?.(value)
    log.write('debug', part, `${what}: done in ${Date.now() - started} ms${outcome ? `, ${outcome}` : ''}`)
    return value
  } catch (cause) {
    log.write('warn', part, `${what}: failed after ${Date.now() - started} ms: ${reasonText(cause)}`)
    throw cause
  }
}

/** A fetch that writes each request with its answer's status, size and time, or why it failed. */
export function loggingFetch(fetcher: typeof fetch, log: LogWriter, part = 'net'): typeof fetch {
  return async (input, init) => {
    if (!log.enabled()) {
      return fetcher(input, init)
    }
    const url = input instanceof Request ? input.url : String(input)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const started = Date.now()
    try {
      const response = await fetcher(input, init)
      const length = response.headers.get('content-length')
      log.write(response.status >= 400 ? 'warn' : 'debug', part,
        `${method} ${url} -> ${response.status} in ${Date.now() - started} ms${length ? `, ${length} bytes` : ''}`)
      return response
    } catch (cause) {
      log.write('warn', part, `${method} ${url} -> failed after ${Date.now() - started} ms: ${reasonText(cause)}`)
      throw cause
    }
  }
}

export interface LogCallsOptions {
  /** Functions that are not written at all. */
  silent?: readonly string[]
  /** Functions written with their first value only, the rest left out. */
  firstOnly?: readonly string[]
  /** Functions written without what they were given, since that holds a secret. */
  secret?: readonly string[]
}

/**
 * The same object, with every function of it writing its calls: what it was given and how long it
 * took, or why it failed. Functions that register a listener, named "on...", stay as they are. While
 * the log is off the functions run untouched.
 */
export function logCalls<Target extends object>(target: Target, log: LogWriter, part: string, options: LogCallsOptions = {}): Target {
  const wrapped = { ...target } as Record<string, unknown>
  for (const [name, value] of Object.entries(target)) {
    if (typeof value !== 'function' || /^on[A-Z]/.test(name) || options.silent?.includes(name)) {
      continue
    }
    const call = value as (...args: unknown[]) => unknown
    wrapped[name] = (...args: unknown[]): unknown => {
      if (!log.enabled()) {
        return call(...args)
      }
      const given = options.secret?.includes(name) || args.length === 0
        ? ''
        : ` ${shortText(options.firstOnly?.includes(name) ? args[0] : args)}`
      const started = Date.now()
      const failed = (cause: unknown): void => {
        log.write('warn', part, `${name}${given}: failed after ${Date.now() - started} ms: ${reasonText(cause)}`)
      }
      let result: unknown
      try {
        result = call(...args)
      } catch (cause) {
        failed(cause)
        throw cause
      }
      if (result instanceof Promise) {
        result.then(() => log.write('debug', part, `${name}${given}: done in ${Date.now() - started} ms`), failed)
      } else {
        log.write('debug', part, `${name}${given}`)
      }
      return result
    }
  }
  return wrapped as Target
}

/** A value as short text for a log line. */
export function shortText(value: unknown, limit = 300): string {
  let text: string
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value)
  } catch {
    text = String(value)
  }
  return text.length > limit ? `${text.slice(0, limit)}...` : text
}
