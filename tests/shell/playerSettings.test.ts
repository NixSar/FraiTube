import { describe, expect, it } from 'vitest'
import { PlayerSettingKey, playerSettings, videoAfterEnd } from '../../packages/shell/src/shared/playerSettings'

describe('PiP setting', () => {
  it('moves the video to PiP when leaving its page unless turned off, under Playback', () => {
    expect(playerSettings.settings.find((setting) => setting.key === PlayerSettingKey.pipOnLeave)).toMatchObject({
      type: 'boolean',
      group: 'Playback',
      default: true
    })
  })
})

describe('play next setting', () => {
  it('is on until turned off, under Playback', () => {
    expect(playerSettings.settings.find((setting) => setting.key === PlayerSettingKey.playNext)).toMatchObject({
      type: 'boolean',
      group: 'Playback',
      default: true
    })
  })

  it('starts the next video when one ends unless it is turned off', () => {
    expect(videoAfterEnd(true, 'UNg5CAfpDPE', false)).toBe('UNg5CAfpDPE')
    expect(videoAfterEnd(undefined, 'UNg5CAfpDPE', false)).toBe('UNg5CAfpDPE')
    expect(videoAfterEnd(false, 'UNg5CAfpDPE', false)).toBeUndefined()
  })

  it('starts nothing when YouTube names no next video', () => {
    expect(videoAfterEnd(true, undefined, false)).toBeUndefined()
  })

  it('starts nothing while the ended video is moving to or from the PiP window', () => {
    expect(videoAfterEnd(true, 'UNg5CAfpDPE', true)).toBeUndefined()
  })
})

describe('subtitle settings', () => {
  it('start low on the picture, white on a 75% black box, in sans-serif at 5%', () => {
    const defaults = Object.fromEntries(playerSettings.settings.map((setting) => [setting.key, setting.default]))
    expect(defaults[PlayerSettingKey.subtitlePosition]).toBe(3)
    expect(defaults[PlayerSettingKey.subtitleFont]).toBe('sans')
    expect(defaults[PlayerSettingKey.subtitleSize]).toBe(5)
    expect(defaults[PlayerSettingKey.subtitleColor]).toBe('#ffffff')
    expect(defaults[PlayerSettingKey.subtitleBackground]).toBe('#000000')
    expect(defaults[PlayerSettingKey.subtitleBackgroundOpacity]).toBe(75)
  })

  it('all show in the Subtitles section', () => {
    const subtitleKeys = Object.values(PlayerSettingKey).filter((key) => key.startsWith('subtitles.'))
    const groups = playerSettings.settings.filter((setting) => subtitleKeys.includes(setting.key as never)).map((setting) => setting.group)
    expect(groups).toEqual(Array(subtitleKeys.length).fill('Subtitles'))
  })
})
