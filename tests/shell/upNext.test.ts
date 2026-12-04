import { describe, expect, it } from 'vitest'
import { UP_NEXT_BESIDE_QUERY, upNextPlace } from '../../packages/shell/src/renderer/modules/watch/upNext'
import { SettingKey, shellSettings } from '../../packages/shell/src/shared/settings'

describe('upNextPlace', () => {
  it('shows the section beside the video in a wide window and under the chapters in a narrow one', () => {
    expect(upNextPlace(20, false, true)).toBe('beside')
    expect(upNextPlace(20, false, false)).toBe('below')
  })

  it('shows no section while it is hidden', () => {
    expect(upNextPlace(20, true, true)).toBe('none')
    expect(upNextPlace(20, true, false)).toBe('none')
  })

  it('shows no section without videos', () => {
    expect(upNextPlace(0, false, true)).toBe('none')
  })

  it('has room beside the video from 1100 pixels of window width', () => {
    expect(UP_NEXT_BESIDE_QUERY).toBe('(width >= 1100px)')
  })
})

describe('column settings', () => {
  it.each([SettingKey.navCollapsed, SettingKey.upNextHidden])('%s is off at first, kept on this computer and not shown in Settings', (key) => {
    expect(shellSettings.settings.find((setting) => setting.key === key)).toMatchObject({
      type: 'boolean',
      default: false,
      local: true,
      hidden: true
    })
  })
})
