import { describe, expect, it } from 'vitest'
import { withoutAppName } from '../../packages/shell/src/main/userAgent'

describe('withoutAppName', () => {
  it('removes the app name and keeps the Electron part', () => {
    const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) fraitube/1.2.0 Chrome/140.0.0.0 Electron/45.4.1 Safari/537.36'
    expect(withoutAppName(userAgent)).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Electron/45.4.1 Safari/537.36'
    )
  })

  it('removes the package name of a development run', () => {
    expect(withoutAppName('Mozilla/5.0 @fraitube/shell/1.2.0 Chrome/140.0.0.0 Electron/45.4.1')).toBe('Mozilla/5.0 Chrome/140.0.0.0 Electron/45.4.1')
  })
})
