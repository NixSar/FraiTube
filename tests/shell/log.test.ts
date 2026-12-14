import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createAppLog,
  CUT,
  errorText,
  formatLogLine,
  isLogEntry,
  isLogFileName,
  LOG_FILE,
  LOG_FLUSH_MS,
  logCalls,
  logFileNames,
  logged,
  loggingFetch,
  MAX_LOG_MESSAGE_LENGTH,
  oldLogFile,
  redact,
  type LogFiles
} from '../../packages/shell/src/shared/log'

/** The log's files kept in memory, with a count of the writes made. */
function memoryFiles() {
  const contents = new Map<string, string>()
  let appends = 0
  const files: LogFiles = {
    size: (name) => new TextEncoder().encode(contents.get(name) ?? '').length,
    append(name, text) {
      appends++
      contents.set(name, (contents.get(name) ?? '') + text)
    },
    rename(from, to) {
      const moved = contents.get(from)
      if (moved !== undefined) {
        contents.set(to, moved)
        contents.delete(from)
      }
    },
    remove(name) {
      contents.delete(name)
    }
  }
  return { files, contents, appends: () => appends }
}

const at = new Date('2026-12-14T09:05:03.007Z')

function setUp(options: { maxBytes?: number; flushMs?: number } = {}) {
  const memory = memoryFiles()
  const log = createAppLog({
    files: memory.files,
    header: () => ['FraiTube 1.2.3 on test'],
    replace: [['C:\\Users\\someone', '~']],
    now: () => at,
    flushMs: options.flushMs ?? 0,
    maxBytes: options.maxBytes
  })
  return { log, ...memory }
}

describe('formatLogLine', () => {
  it('writes the time with milliseconds, the level, the part and the message', () => {
    expect(formatLogLine(at, 'info', 'player', 'Starting')).toBe('2026-12-14T09:05:03.007Z INFO  [player] Starting\n')
    expect(formatLogLine(at, 'error', 'main', 'Broke')).toBe('2026-12-14T09:05:03.007Z ERROR [main] Broke\n')
  })

  it('indents the further lines of a message, so each entry starts with its time', () => {
    expect(formatLogLine(at, 'warn', 'page', 'Error: no\r\n    at a\nat b')).toBe('2026-12-14T09:05:03.007Z WARN  [page] Error: no\n        at a\n    at b\n')
  })

  it('shortens a message that is too long', () => {
    const line = formatLogLine(at, 'debug', 'net', 'x'.repeat(MAX_LOG_MESSAGE_LENGTH + 500))
    expect(line.length).toBeLessThan(MAX_LOG_MESSAGE_LENGTH + 100)
    expect(line.endsWith(' [shortened]\n')).toBe(true)
  })
})

describe('redact', () => {
  it('keeps the plain parts of an address and cuts the rest', () => {
    expect(redact('GET https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1 -> 200')).toBe('GET https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1 -> 200')
    expect(redact('https://rr1---sn-a.googlevideo.com/videoplayback?expire=1765&ip=203.0.113.7&itag=18&sig=AbCd&pot=Mn1x'))
      .toBe(`https://rr1---sn-a.googlevideo.com/videoplayback?expire=${CUT}&ip=${CUT}&itag=18&sig=${CUT}&pot=${CUT}`)
  })

  it('cuts the values of secret headers and fields', () => {
    expect(redact('Authorization: Basic dXNlcjpwYXNz')).toBe(`Authorization: ${CUT}`)
    expect(redact('{"password":"hunter2","user":"me"}')).toBe(`{"password":"${CUT}","user":"me"}`)
    expect(redact('cookie=abc123; x-goog-visitor-id: CgtW')).toBe(`cookie=${CUT}; x-goog-visitor-id: ${CUT}`)
    expect(redact('Set-Cookie: VISITOR=abc')).toBe(`Set-Cookie: ${CUT}`)
  })

  it('cuts a token or signature written outside an address', () => {
    expect(redact('pot=Mn1xShort&itag=18 sig: AbCd')).toBe(`pot=${CUT}&itag=18 sig: ${CUT}`)
  })

  it('leaves a name that only ends in a secret word', () => {
    expect(redact('sync:webdav-has-password: done in 2 ms')).toBe('sync:webdav-has-password: done in 2 ms')
  })

  it('cuts any long token, wherever it stands', () => {
    const token = 'MnQz'.repeat(30)
    expect(redact(`token ${token}== made`)).toBe(`token ${CUT} made`)
    expect(redact('video dQw4w9WgXcQ of channel UCuAXFkgsw1L7xaCfnd5JJOw')).toBe('video dQw4w9WgXcQ of channel UCuAXFkgsw1L7xaCfnd5JJOw')
  })

  it('swaps the texts it is given, such as the home folder', () => {
    expect(redact('at C:\\Users\\someone\\AppData\\app.asar\\main.js:1', [['C:\\Users\\someone', '~']])).toBe('at ~\\AppData\\app.asar\\main.js:1')
  })
})

describe('isLogEntry', () => {
  it('takes a known level, a short part name and a text', () => {
    expect(isLogEntry('info', 'player', 'Starting')).toBe(true)
    expect(isLogEntry('trace', 'player', 'Starting')).toBe(false)
    expect(isLogEntry('info', 'Player!', 'Starting')).toBe(false)
    expect(isLogEntry('info', 'p'.repeat(41), 'Starting')).toBe(false)
    expect(isLogEntry('info', 'player', 12)).toBe(false)
  })
})

describe('log file names', () => {
  it('names the file being written and three rolled-over ones', () => {
    expect(logFileNames()).toEqual(['fraitube.log', 'fraitube.1.log', 'fraitube.2.log', 'fraitube.3.log'])
    expect(isLogFileName('fraitube.2.log')).toBe(true)
    expect(isLogFileName('fraitube.4.log')).toBe(false)
    expect(isLogFileName('fraitube.db')).toBe(false)
  })
})

describe('createAppLog', () => {
  it('writes nothing while it is off', () => {
    const { log, contents, appends } = setUp()
    log.write('error', 'main', 'Broke')
    log.flush()
    expect(log.enabled()).toBe(false)
    expect(appends()).toBe(0)
    expect(contents.size).toBe(0)
    expect(log.bytes()).toBe(0)
  })

  it('starts with the session lines when turned on, and ends with a line when turned off', () => {
    const { log, contents } = setUp()
    log.setEnabled(true)
    log.write('info', 'player', 'Starting dQw4w9WgXcQ')
    log.setEnabled(false)
    log.write('info', 'player', 'Not written')
    expect(contents.get(LOG_FILE)).toBe(
      '2026-12-14T09:05:03.007Z INFO  [log] Verbose logging is on\n    FraiTube 1.2.3 on test\n' +
      '2026-12-14T09:05:03.007Z INFO  [player] Starting dQw4w9WgXcQ\n' +
      '2026-12-14T09:05:03.007Z INFO  [log] Verbose logging is turned off\n'
    )
  })

  it('cuts secrets out of every entry', () => {
    const { log, contents } = setUp()
    log.setEnabled(true)
    log.write('debug', 'net', 'POST https://x.googlevideo.com/videoplayback?pot=Secret1&itag=18 -> 200')
    log.write('error', 'main', 'at C:\\Users\\someone\\app\\main.js')
    const text = contents.get(LOG_FILE) ?? ''
    expect(text).not.toContain('Secret1')
    expect(text).toContain(`pot=${CUT}&itag=18`)
    expect(text).not.toContain('someone')
    expect(text).toContain('at ~\\app\\main.js')
  })

  it('writes an entry at the time it is given', () => {
    const { log, contents } = setUp()
    log.setEnabled(true)
    log.write('info', 'android', 'The app left the front', new Date('2026-12-14T09:04:00.000Z'))
    expect(contents.get(LOG_FILE)).toContain('2026-12-14T09:04:00.000Z INFO  [android] The app left the front\n')
  })

  it('rolls a full file over and keeps three old ones', () => {
    const { log, contents } = setUp({ maxBytes: 200 })
    log.setEnabled(true)
    for (let round = 1; round <= 12; round++) {
      log.write('info', 'test', `round ${round} ${'word '.repeat(20)}`)
    }
    expect([...contents.keys()].sort()).toEqual(['fraitube.1.log', 'fraitube.2.log', 'fraitube.3.log', 'fraitube.log'])
    expect(contents.get(LOG_FILE)).toContain('round 12 ')
    expect(contents.get(oldLogFile(1))).toContain('round 11 ')
    expect(contents.get(oldLogFile(3))).toContain('round 9 ')
    // The oldest rounds are gone, so the log never grows past its files.
    expect([...contents.values()].join('')).not.toContain('round 1 ')
    for (const text of contents.values()) {
      expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(200)
    }
    expect(log.bytes()).toBe([...contents.values()].join('').length)
  })

  it('deletes every file, and a log that is on starts a new one', () => {
    const { log, contents } = setUp({ maxBytes: 200 })
    log.setEnabled(true)
    for (let round = 1; round <= 6; round++) {
      log.write('info', 'test', `round ${round} ${'word '.repeat(20)}`)
    }
    log.remove()
    expect([...contents.keys()]).toEqual([LOG_FILE])
    expect(contents.get(LOG_FILE)).toBe('2026-12-14T09:05:03.007Z INFO  [log] Verbose logging is on\n    FraiTube 1.2.3 on test\n')
    log.setEnabled(false)
    log.remove()
    expect(contents.size).toBe(0)
  })

  it('carries on when the file cannot be written', () => {
    const memory = memoryFiles()
    let broken = true
    const log = createAppLog({
      files: {
        ...memory.files,
        append(name, text) {
          if (broken) {
            throw new Error('disk full')
          }
          memory.files.append(name, text)
        }
      },
      header: () => [],
      now: () => at,
      flushMs: 0
    })
    log.setEnabled(true)
    expect(() => log.write('info', 'test', 'lost')).not.toThrow()
    broken = false
    log.write('info', 'test', 'kept')
    expect(memory.contents.get(LOG_FILE)).toBe('2026-12-14T09:05:03.007Z INFO  [test] kept\n')
  })

  describe('with lines waiting to be written together', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('writes the waiting lines in one go after a moment, and an error at once', () => {
      const { log, contents, appends } = setUp({ flushMs: LOG_FLUSH_MS })
      log.setEnabled(true)
      log.write('debug', 'net', 'one')
      log.write('debug', 'net', 'two')
      expect(appends()).toBe(0)
      vi.advanceTimersByTime(LOG_FLUSH_MS)
      expect(appends()).toBe(1)
      log.write('debug', 'net', 'three')
      log.write('error', 'main', 'Broke')
      expect(appends()).toBe(2)
      expect(contents.get(LOG_FILE)).toContain('[net] three\n2026-12-14T09:05:03.007Z ERROR [main] Broke\n')
    })
  })
})

describe('errorText', () => {
  it('gives an error with its name, message and stack, and other values as text', () => {
    const error = new TypeError('no data')
    expect(errorText(error)).toContain('TypeError: no data')
    expect(errorText(error)).toContain('log.test.ts')
    expect(errorText('plain')).toBe('plain')
    expect(errorText({ code: 7 })).toBe('{"code":7}')
    expect(errorText(undefined)).toBe('undefined')
  })
})

describe('logged', () => {
  it('writes that the work was done, with what came of it, or why it failed', async () => {
    const { log, contents } = setUp()
    log.setEnabled(true)
    await expect(logged(log, 'playback', 'Playback data for abc', async () => 'OK', (status) => `status ${status}`)).resolves.toBe('OK')
    await expect(logged(log, 'token', 'Playback token', async () => {
      throw new Error('refused')
    })).rejects.toThrow('refused')
    const text = contents.get(LOG_FILE) ?? ''
    expect(text).toMatch(/DEBUG \[playback\] Playback data for abc: done in \d+ ms, status OK\n/)
    expect(text).toMatch(/WARN {2}\[token\] Playback token: failed after \d+ ms: refused\n/)
  })

  it('runs the work untouched while the log is off', async () => {
    const { log, appends } = setUp()
    await expect(logged(log, 'token', 'Playback token', async () => 'made')).resolves.toBe('made')
    expect(appends()).toBe(0)
  })
})

describe('loggingFetch', () => {
  it('writes each request with its status, and a failed one with the reason', async () => {
    const { log, contents } = setUp()
    log.setEnabled(true)
    const answers: (Response | Error)[] = [
      new Response('ok', { status: 200, headers: { 'content-length': '2' } }),
      new Response('', { status: 403 }),
      new TypeError('Unable to resolve host')
    ]
    const fetcher = loggingFetch(async () => {
      const answer = answers.shift()
      if (!answer || answer instanceof Error) {
        throw answer ?? new Error('none')
      }
      return answer
    }, log)
    expect((await fetcher('https://www.youtube.com/watch?v=abc')).status).toBe(200)
    expect((await fetcher('https://x.googlevideo.com/videoplayback?pot=Secret1', { method: 'post' })).status).toBe(403)
    await expect(fetcher('https://www.youtube.com/youtubei/v1/player')).rejects.toThrow('Unable to resolve host')
    const text = contents.get(LOG_FILE) ?? ''
    expect(text).toMatch(/DEBUG \[net\] GET https:\/\/www\.youtube\.com\/watch\?v=abc -> 200 in \d+ ms, 2 bytes\n/)
    expect(text).toMatch(/WARN {2}\[net\] POST https:\/\/x\.googlevideo\.com\/videoplayback\?pot=\[cut\] -> 403 in \d+ ms\n/)
    expect(text).toMatch(/WARN {2}\[net\] GET https:\/\/www\.youtube\.com\/youtubei\/v1\/player -> failed after \d+ ms: Unable to resolve host\n/)
  })

  it('passes requests straight on while the log is off', async () => {
    const { log, appends } = setUp()
    const fetcher = loggingFetch(async () => new Response('ok'), log)
    expect(await (await fetcher('https://www.youtube.com/')).text()).toBe('ok')
    expect(appends()).toBe(0)
  })
})

describe('logCalls', () => {
  function bridge() {
    return {
      phone: true,
      getPlayback: async (videoId: string, fresh?: boolean) => `${videoId}:${String(fresh)}`,
      setSetting: async (key: string, value: unknown) => void [key, value],
      setWebdavPassword: async (password: string) => void password,
      openWindow: (path: string) => void path,
      fetch: async () => 'body',
      syncNow: async (): Promise<string> => {
        throw new Error('offline')
      },
      onSettingChanged: (listener: () => void) => () => void listener
    }
  }

  it('writes each call with what it was given, and leaves out secrets and silent calls', async () => {
    const { log, contents } = setUp()
    log.setEnabled(true)
    const target = bridge()
    const wrapped = logCalls(target, log, 'call', { silent: ['fetch'], firstOnly: ['setSetting'], secret: ['setWebdavPassword'] })
    expect(await wrapped.getPlayback('abc', true)).toBe('abc:true')
    await wrapped.setSetting('sync.webdavUser', 'me')
    await wrapped.setWebdavPassword('hunter2')
    wrapped.openWindow('/history')
    await wrapped.fetch()
    await expect(wrapped.syncNow()).rejects.toThrow('offline')
    await Promise.resolve()
    const text = contents.get(LOG_FILE) ?? ''
    expect(text).toMatch(/DEBUG \[call\] getPlayback \["abc",true\]: done in \d+ ms\n/)
    expect(text).toMatch(/DEBUG \[call\] setSetting sync\.webdavUser: done in \d+ ms\n/)
    expect(text).toMatch(/DEBUG \[call\] setWebdavPassword: done in \d+ ms\n/)
    expect(text).toContain('DEBUG [call] openWindow ["/history"]\n')
    expect(text).toMatch(/WARN {2}\[call\] syncNow: failed after \d+ ms: offline\n/)
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain('"me"')
    expect(text).not.toContain('fetch')
    expect(wrapped.phone).toBe(true)
    expect(wrapped.onSettingChanged).toBe(target.onSettingChanged)
  })

  it('runs the calls untouched while the log is off', async () => {
    const { log, appends } = setUp()
    const wrapped = logCalls(bridge(), log, 'call')
    expect(await wrapped.getPlayback('abc')).toBe('abc:undefined')
    expect(appends()).toBe(0)
  })
})
