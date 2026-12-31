import { describe, expect, it } from 'vitest'
import { checkSettingDefinitions } from '../../packages/app-api/src/settings'
import { allSettingDefinitions } from '../../packages/shell/src/shared/settings'
import { DESKTOP_SETUP, PHONE_SETUP, visitorRuleSetting, WAY_SETTING, wayChoices, waySettings, withWaySetup, type WaySetup } from '../../packages/shell/src/shared/waySettings'
import { WAY_LIST } from '../../packages/youtube/src/wayList'

describe('the settings about reaching YouTube', () => {
  it('has one for the way tried first and one for the visitor number of every way', () => {
    expect(waySettings.map((setting) => setting.key)).toEqual([WAY_SETTING, ...WAY_LIST.map((way) => visitorRuleSetting(way.name))])
    expect(() => checkSettingDefinitions(waySettings)).not.toThrow()
  })

  it('stays on this device and shows in the Debugging panel only', () => {
    for (const setting of waySettings) {
      expect(setting).toMatchObject({ local: true, hidden: true })
      expect(allSettingDefinitions()).toContainEqual(setting)
    }
  })

  it('gives each app its own defaults', () => {
    const keys = [WAY_SETTING, visitorRuleSetting('desktop'), visitorRuleSetting('mobile'), visitorRuleSetting('vision')]
    const defaults = (setup: WaySetup): unknown[] => {
      const settings = withWaySetup(allSettingDefinitions(), setup)
      expect(settings).toHaveLength(allSettingDefinitions().length)
      expect(() => checkSettingDefinitions(settings)).not.toThrow()
      return keys.map((key) => settings.find((setting) => setting.key === key)?.default)
    }
    expect(defaults(DESKTOP_SETUP)).toEqual(['desktop', 'everyVideo', 'keep', 'keep'])
    expect(defaults(PHONE_SETUP)).toEqual(['vision', 'keep', 'keep', 'keep'])
  })

  it('names every way in the order of both apps', () => {
    const names = WAY_LIST.map((way) => way.name).sort()
    expect([...DESKTOP_SETUP.order].sort()).toEqual(names)
    expect([...PHONE_SETUP.order].sort()).toEqual(names)
  })
})

describe('wayChoices', () => {
  it('reads the saved choice at every call', () => {
    const saved: Record<string, unknown> = {}
    const choices = wayChoices((key) => saved[key], DESKTOP_SETUP)
    expect(choices.way()).toBe('desktop')
    expect(choices.visitorRule('desktop')).toBe('everyVideo')
    expect(choices.visitorRule('mobile')).toBe('keep')
    saved[WAY_SETTING] = 'mobile'
    saved[visitorRuleSetting('desktop')] = 'keep'
    saved[visitorRuleSetting('mobile')] = 'everyVideo'
    expect(choices.way()).toBe('mobile')
    expect(choices.visitorRule('desktop')).toBe('keep')
    expect(choices.visitorRule('mobile')).toBe('everyVideo')
  })
})
