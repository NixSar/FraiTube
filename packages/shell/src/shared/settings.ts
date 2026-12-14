import type { SettingDefinition, SettingsSection } from '@fraitube/app-api/settings'
import { backupSettings } from './backupSettings'
import { debugSettings } from './debugSettings'
import { playerSettings } from './playerSettings'
import { searchHistorySettings } from './searchHistory'
import { sponsorBlockSettings } from './sponsorBlockSettings'
import { syncSettings } from './syncSettings'

export const THEMES = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'solarized-light', label: 'Solarized light' },
  { value: 'solarized-dark', label: 'Solarized dark' },
  { value: 'black', label: 'Black' }
]

/** The tabs the app can open at; each value is the name of the tab's route. */
export const START_PAGES = [
  { value: 'subscriptions', label: 'New videos' },
  { value: 'channels', label: 'Subscriptions' },
  { value: 'history', label: 'History' }
]

/** How often New videos fetches from YouTube again: every so many hours, or only when asked. */
export const FEED_REFRESH_CHOICES = [
  { value: '1', label: 'Every hour' },
  ...[2, 3, 6, 12, 24].map((hours) => ({ value: String(hours), label: `Every ${hours} hours` })),
  { value: 'off', label: 'Off' }
]

export const SettingKey = {
  theme: 'appearance.theme',
  accent: 'appearance.accent',
  startPage: 'appearance.startPage',
  feedRefresh: 'subscriptions.refresh',
  checkUpdates: 'updates.checkOnStart',
  checkUpdatesPhone: 'updates.checkOnStartPhone',
  githubUpdatesAccepted: 'updates.githubAccepted',
  showShorts: 'shorts.show',
  dismissedUpdate: 'updates.dismissed',
  navCollapsed: 'appearance.navCollapsed',
  upNextHidden: 'watch.upNextHidden',
  windowBounds: 'window.bounds'
} as const

/** Whether shorts show, for a saved Show Shorts value: only when it is turned on. */
export function shortsShown(value: unknown): boolean {
  return value === true
}

/** The items to show: every one while shorts show, otherwise those not marked as shorts. */
export function withoutHiddenShorts<Item extends { short?: boolean }>(items: readonly Item[], showShorts: boolean): Item[] {
  return showShorts ? [...items] : items.filter((item) => item.short !== true)
}

/** The route the app opens at for a saved start page value, New videos when the value is not one of the tabs. */
export function startPageRoute(value: unknown): string {
  return START_PAGES.find((page) => page.value === value)?.value ?? 'subscriptions'
}

/**
 * How old a fetched feed may be before opening New videos fetches it again, for a saved refresh value:
 * undefined for Off, where it fetches only on Refresh or for a new subscription, and an hour for a value
 * that is not one of the choices.
 */
export function feedMaxAgeMs(value: unknown): number | undefined {
  if (value === 'off') {
    return undefined
  }
  const choice = FEED_REFRESH_CHOICES.find((option) => option.value === value)
  return Number(choice?.value ?? 1) * 60 * 60_000
}

/** Settings owned by the shell itself. */
export const shellSettings: SettingsSection = {
  title: 'General',
  settings: [
    { key: SettingKey.startPage, label: 'Open the app at', type: 'choice', options: START_PAGES, default: 'subscriptions' },
    { key: SettingKey.theme, label: 'Theme', keywords: ['appearance'], type: 'choice', options: THEMES, default: 'system' },
    { key: SettingKey.accent, label: 'Accent color', keywords: ['appearance'], type: 'color', default: '#3d7bd9' },
    { key: SettingKey.checkUpdates, label: 'Check for updates when FraiTube starts', type: 'boolean', default: true },
    { key: SettingKey.showShorts, label: 'Show Shorts', group: 'Content', type: 'boolean', default: false },
    { key: SettingKey.feedRefresh, label: 'Refresh New videos', group: 'Content', type: 'choice', options: FEED_REFRESH_CHOICES, default: '1' },
    // The phone's own Check for updates when FraiTube starts. It is off until turned on and never syncs,
    // since F-Droid marks an app that checks for updates by default.
    { key: SettingKey.checkUpdatesPhone, label: 'Check for updates on start on this phone', type: 'boolean', default: false, local: true, hidden: true },
    // Set once the phone's user agreed that updates from GitHub skip F-Droid's checks.
    { key: SettingKey.githubUpdatesAccepted, label: 'Updates from GitHub accepted', type: 'boolean', default: false, local: true, hidden: true },
    // The version whose update banner was dismissed; the banner shows again for a newer one.
    { key: SettingKey.dismissedUpdate, label: 'Dismissed update', type: 'text', maxLength: 40, default: '', local: true, hidden: true },
    // Set with the button before the Back arrow: the side column shows its icons alone.
    { key: SettingKey.navCollapsed, label: 'Side column collapsed', type: 'boolean', default: false, local: true, hidden: true },
    // Set with the button at the end of the top bar: the watch page shows no "Perhaps This Next" section.
    { key: SettingKey.upNextHidden, label: 'Perhaps This Next hidden', type: 'boolean', default: false, local: true, hidden: true },
    {
      key: SettingKey.windowBounds,
      label: 'Window size and position',
      type: 'bounds',
      default: { width: 1200, height: 800, maximized: false },
      local: true,
      hidden: true
    }
  ]
}

/** The settings sections of every installed module. The main process checks and stores values against these. */
export const installedSettings: SettingsSection[] = [shellSettings, playerSettings, searchHistorySettings, sponsorBlockSettings, syncSettings, backupSettings, debugSettings]

export function allSettingDefinitions(): SettingDefinition[] {
  return installedSettings.flatMap((section) => section.settings)
}
