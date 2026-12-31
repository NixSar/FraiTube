import type { SettingDefinition } from '@fraitube/app-api/settings'
import type { VisitorRule } from '@fraitube/youtube/visitorRule'
import { isWayName, WAY_LIST, wayLabel, type WayName } from '@fraitube/youtube/wayList'

/** How an app reaches YouTube while nothing else is chosen in its settings. */
export interface WaySetup {
  /** The ways in the order they are tried. One that is not named comes last. */
  order: readonly [WayName, ...WayName[]]
  /** How often a refused video is tried in a way, where it is not the usual number. */
  tries: Partial<Record<WayName, number>>
  /** The ways that take a new visitor number for every video. The others keep theirs until YouTube refuses it. */
  newNumbers: readonly WayName[]
}

export const DESKTOP_SETUP: WaySetup = { order: ['desktop', 'vision', 'mobile'], tries: { desktop: 4 }, newNumbers: ['desktop'] }
export const PHONE_SETUP: WaySetup = { order: ['vision', 'mobile', 'desktop'], tries: {}, newNumbers: [] }

/** The way of reaching YouTube that is tried first. */
export const WAY_SETTING = 'debug.youtubeWay'

/** The setting for when a way's visitor number changes. Every way has its own. */
export function visitorRuleSetting(way: WayName): string {
  return `debug.visitorNumber.${way}`
}

export const VISITOR_RULES: { value: VisitorRule, label: string }[] = [
  { value: 'keep', label: 'Keep the same' },
  { value: 'everyVideo', label: 'New for every video' }
]

/**
 * The settings of the Debugging section's panel about reaching YouTube. They belong to this device and
 * never sync. Each app gives them its own defaults with `withWaySetup`.
 */
export const waySettings: SettingDefinition[] = [
  {
    key: WAY_SETTING,
    label: 'YouTube connection',
    type: 'choice',
    options: WAY_LIST.map(({ name, label }) => ({ value: name, label })),
    default: 'desktop',
    local: true,
    hidden: true
  },
  ...WAY_LIST.map(({ name }): SettingDefinition => ({
    key: visitorRuleSetting(name),
    label: `${wayLabel(name)} visitor number`,
    type: 'choice',
    options: VISITOR_RULES,
    default: 'keep',
    local: true,
    hidden: true
  }))
]

function defaultRule(setup: WaySetup, way: WayName): VisitorRule {
  return setup.newNumbers.includes(way) ? 'everyVideo' : 'keep'
}

/** The settings with the defaults of an app's own setup. */
export function withWaySetup(definitions: readonly SettingDefinition[], setup: WaySetup): SettingDefinition[] {
  const defaults = new Map<string, string>([
    [WAY_SETTING, setup.order[0]],
    ...WAY_LIST.map(({ name }): [string, string] => [visitorRuleSetting(name), defaultRule(setup, name)])
  ])
  return definitions.map((definition) => {
    const own = defaults.get(definition.key)
    return own !== undefined && definition.type === 'choice' ? { ...definition, default: own } : definition
  })
}

export interface WayChoices {
  way: () => WayName
  visitorRule: (way: WayName) => VisitorRule
  order: readonly WayName[]
  tries: Partial<Record<WayName, number>>
}

/** An app's setup with what is chosen now, read from the saved settings at every call. */
export function wayChoices(read: (key: string) => unknown, setup: WaySetup): WayChoices {
  return {
    way() {
      const chosen = read(WAY_SETTING)
      return isWayName(chosen) ? chosen : setup.order[0]
    },
    visitorRule(way) {
      const chosen = read(visitorRuleSetting(way))
      return chosen === 'keep' || chosen === 'everyVideo' ? chosen : defaultRule(setup, way)
    },
    order: setup.order,
    tries: setup.tries
  }
}
