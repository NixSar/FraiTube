import { describe, expect, it } from 'vitest'
import { createQualityChoice, type StreamChoice } from '../../packages/shell/src/renderer/modules/watch/qualityChoice'

const ENGLISH = 'en.4'
const GERMAN = 'de.3'

function choiceFrom(playing: number) {
  let wanted: StreamChoice = { height: playing, audioTrack: ENGLISH }
  let current = wanted
  const switches: StreamChoice[] = []
  const shown: (number | string | undefined)[] = []
  const waiting: (() => void)[] = []
  const choice = createQualityChoice({
    wanted: () => wanted,
    playing: () => current,
    switchTo(next) {
      current = next
      switches.push(next)
      return new Promise((resolve) => { waiting.push(resolve) })
    },
    onSwitching: (next, languageChanges) => { shown.push(languageChanges ? next?.audioTrack : next?.height) }
  })
  return {
    choice,
    want: (height: number) => { wanted = { ...wanted, height } },
    hear: (audioTrack: string) => { wanted = { ...wanted, audioTrack } },
    switches,
    heights: () => switches.map((next) => next.height),
    shown,
    async finish() {
      waiting.shift()?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
}
describe('createQualityChoice', () => {
  it('switches to the wanted quality, and says so until it is there', async () => {
    const { choice, want, heights, switches, shown, finish } = choiceFrom(2160)
    choice.apply()
    expect(switches).toEqual([])
    want(1080)
    choice.apply()
    expect(heights()).toEqual([1080])
    expect(shown).toEqual([1080])
    await finish()
    expect(shown).toEqual([1080, undefined])
  })

  it('applies a quality picked while the player reconnects as soon as that is done', () => {
    const { choice, want, heights, switches } = choiceFrom(2160)
    choice.hold()
    want(1440)
    choice.apply()
    want(1080)
    choice.apply()
    expect(switches).toEqual([])
    choice.release()
    expect(heights()).toEqual([1080])
  })

  it('does nothing after a reconnect when the wanted quality plays already', () => {
    const { choice, switches } = choiceFrom(2160)
    choice.hold()
    choice.release()
    expect(switches).toEqual([])
  })

  it('names the last of two choices until that one is there', async () => {
    const { choice, want, shown, finish } = choiceFrom(2160)
    want(1080)
    choice.apply()
    want(1440)
    choice.apply()
    await finish()
    expect(shown).toEqual([1080, 1440])
    await finish()
    expect(shown).toEqual([1080, 1440, undefined])
  })

  it('forgets a running switch and a reconnect when another video loads', async () => {
    const { choice, want, heights, shown, finish } = choiceFrom(2160)
    want(1080)
    choice.apply()
    choice.hold()
    choice.reset()
    expect(shown).toEqual([1080, undefined])
    await finish()
    expect(shown).toEqual([1080, undefined])
    want(720)
    choice.apply()
    expect(heights()).toEqual([1080, 720])
  })

  it('switches the language at the same quality, and names the language', async () => {
    const { choice, hear, switches, shown, finish } = choiceFrom(1080)
    hear(GERMAN)
    choice.apply()
    choice.apply()
    expect(switches).toEqual([{ height: 1080, audioTrack: GERMAN }])
    expect(shown).toEqual([GERMAN])
    await finish()
    expect(shown).toEqual([GERMAN, undefined])
  })

  it('keeps the language through a quality change, and names the quality', () => {
    const { choice, want, hear, switches, shown } = choiceFrom(1080)
    hear(GERMAN)
    choice.apply()
    want(720)
    choice.apply()
    expect(switches.at(-1)).toEqual({ height: 720, audioTrack: GERMAN })
    expect(shown).toEqual([GERMAN, 720])
  })

  it('applies a language picked while the player reconnects as soon as that is done', () => {
    const { choice, hear, switches } = choiceFrom(1080)
    choice.hold()
    hear(GERMAN)
    choice.apply()
    expect(switches).toEqual([])
    choice.release()
    expect(switches).toEqual([{ height: 1080, audioTrack: GERMAN }])
  })
})
