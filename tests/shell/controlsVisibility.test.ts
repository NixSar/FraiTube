import { describe, expect, it } from 'vitest'
import {
  AUDIO_BUTTON_WIDTH,
  CONTROL_PART_MIN_WIDTH,
  controlsHideDelay,
  createRevealingTouch,
  HIDE_CONTROLS_MS,
  nextMenuIndex,
  PAUSED_HIDE_MS,
  playerMenuMaxHeight,
  shownControlParts,
  TOUCH_CLICK_MS,
  type ControlPart
} from '../../packages/shell/src/renderer/modules/watch/controlsVisibility'
import { ICONS, isIconName } from '../../packages/shell/src/renderer/components/icons'
import { NAV_ORDER } from '../../packages/shell/src/renderer/sideNav'

describe('controls hiding', () => {
  it('hides a playing video\'s controls a while after the pointer stops, wherever it is', () => {
    expect(controlsHideDelay({ paused: false, pointerInside: true, inUse: false })).toBe(HIDE_CONTROLS_MS)
    expect(controlsHideDelay({ paused: false, pointerInside: false, inUse: false })).toBe(HIDE_CONTROLS_MS)
    expect(controlsHideDelay({ paused: false, pointerInside: false, inUse: true })).toBe(HIDE_CONTROLS_MS)
  })

  it('keeps a paused video\'s controls while the pointer is over the player', () => {
    expect(controlsHideDelay({ paused: true, pointerInside: true, inUse: false })).toBeUndefined()
  })

  it('keeps a paused video\'s controls while they are in use, with the pointer away', () => {
    expect(controlsHideDelay({ paused: true, pointerInside: false, inUse: true })).toBeUndefined()
  })

  it('hides a paused video\'s controls 1 second after the pointer is away', () => {
    expect(PAUSED_HIDE_MS).toBe(1000)
    expect(controlsHideDelay({ paused: true, pointerInside: false, inUse: false })).toBe(PAUSED_HIDE_MS)
  })
})

describe('player menus', () => {
  it('stays inside the player, however tall, and never gets smaller than two items', () => {
    expect(playerMenuMaxHeight(1440)).toBeLessThan(1440)
    expect(playerMenuMaxHeight(360)).toBeLessThan(360)
    expect(playerMenuMaxHeight(60)).toBe(64)
  })

  it('keeps a menu above a phone\'s 48 pixel buttons inside the player', () => {
    // The menu opens 6 pixels above the button, and the button sits 8 pixels above the player's lower edge.
    expect(playerMenuMaxHeight(265)).toBeLessThanOrEqual(265 - 48 - 8 - 6)
  })

  it('moves between items with the arrow keys, going round at the ends', () => {
    expect(nextMenuIndex(0, 3, 1)).toBe(1)
    expect(nextMenuIndex(2, 3, 1)).toBe(0)
    expect(nextMenuIndex(0, 3, -1)).toBe(2)
    expect(nextMenuIndex(-1, 3, 1)).toBe(0)
    expect(nextMenuIndex(-1, 3, -1)).toBe(2)
    expect(nextMenuIndex(0, 0, 1)).toBe(-1)
  })
})

describe('the touch that brings up hidden controls', () => {
  it('owns the mouse events it causes, so they reach no button and no seek bar', () => {
    let now = 1000
    const touch = createRevealingTouch(() => now)
    touch.start(false)
    expect(touch.owns()).toBe(true)
    now = 5000
    touch.end()
    now += TOUCH_CLICK_MS - 1
    expect(touch.owns()).toBe(true)
    now += 1
    expect(touch.owns()).toBe(false)
  })

  it('leaves a touch alone that finds the controls shown, even right after the first one', () => {
    let now = 1000
    const touch = createRevealingTouch(() => now)
    touch.start(false)
    touch.end()
    now += 100
    touch.start(true)
    expect(touch.owns()).toBe(false)
    touch.end()
    expect(touch.owns()).toBe(false)
  })

  it('leaves a mouse alone', () => {
    expect(createRevealingTouch(() => 0).owns()).toBe(false)
  })
})

describe('control bar parts', () => {
  /** The parts left out as the player narrows, first to last. */
  function droppingOrder(): ControlPart[] {
    const dropped: ControlPart[] = []
    for (let width = 1200; width >= 0; width--) {
      const shown = shownControlParts(width)
      for (const part of Object.keys(shown) as ControlPart[]) {
        if (!shown[part] && !dropped.includes(part)) {
          dropped.push(part)
        }
      }
    }
    return dropped
  }

  it('shows every part in a wide player', () => {
    expect(Object.values(shownControlParts(1200)).every(Boolean)).toBe(true)
  })

  it('leaves out the chapter title, quality, time, audio, PiP and subtitles in that order', () => {
    expect(droppingOrder()).toEqual(['chapter', 'quality', 'time', 'audio', 'pip', 'subtitles'])
  })

  it('shows a part from exactly its narrowest width', () => {
    for (const [part, width] of Object.entries(CONTROL_PART_MIN_WIDTH) as [ControlPart, number][]) {
      expect(shownControlParts(width)[part]).toBe(true)
      expect(shownControlParts(width - 1)[part]).toBe(false)
    }
  })

  it('makes room for the audio button: the wider parts wait for that much more width', () => {
    const { time, quality, audio, pip } = CONTROL_PART_MIN_WIDTH
    expect(shownControlParts(time, true)).toMatchObject({ audio: true, time: false })
    expect(shownControlParts(time + AUDIO_BUTTON_WIDTH, true).time).toBe(true)
    expect(shownControlParts(quality, true).quality).toBe(false)
    expect(shownControlParts(quality + AUDIO_BUTTON_WIDTH, true).quality).toBe(true)
    expect(shownControlParts(audio - 1, true)).toMatchObject({ audio: false, pip: true })
    expect(shownControlParts(pip, true).pip).toBe(true)
  })

  it('shows the audio button on the narrowest phones, 320 pixels wide', () => {
    expect(shownControlParts(320, true)).toMatchObject({ audio: true, subtitles: true, pip: true, time: false })
  })
})

describe('icons', () => {
  it('has an icon for every side column link', () => {
    for (const route of Object.keys(NAV_ORDER)) {
      expect(isIconName(route)).toBe(true)
    }
  })

  it('has every player icon', () => {
    for (const name of ['play', 'pause', 'volume', 'mute', 'audio', 'subtitles', 'fullscreen', 'exitFullscreen', 'pip', 'close']) {
      expect(isIconName(name)).toBe(true)
    }
    expect(isIconName('missing')).toBe(false)
    expect(isIconName('toString')).toBe(false)
  })

  it('draws every icon with at least one path', () => {
    for (const paths of Object.values(ICONS)) {
      expect(paths.length).toBeGreaterThan(0)
      for (const path of paths) {
        expect(path.d).toMatch(/^M/)
      }
    }
  })
})
