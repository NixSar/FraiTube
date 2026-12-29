import { describe, expect, it } from 'vitest'
import { createQualityChoice } from '../../packages/shell/src/renderer/modules/watch/qualityChoice'

function choiceFrom(playing: number): { choice: ReturnType<typeof createQualityChoice>; want(height: number): void; switches: number[]; shown: (number | undefined)[]; finish(): Promise<void> } {
  let wanted = playing
  let height = playing
  const switches: number[] = []
  const shown: (number | undefined)[] = []
  const waiting: (() => void)[] = []
  const choice = createQualityChoice({
    wanted: () => wanted,
    playing: () => height,
    switchTo(next) {
      height = next
      switches.push(next)
      return new Promise((resolve) => { waiting.push(resolve) })
    },
    onSwitching: (next) => { shown.push(next) }
  })
  return {
    choice,
    want: (next) => { wanted = next },
    switches,
    shown,
    async finish() {
      waiting.shift()?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
}

describe('createQualityChoice', () => {
  it('switches to the wanted quality, and says so until it is there', async () => {
    const { choice, want, switches, shown, finish } = choiceFrom(2160)
    choice.apply()
    expect(switches).toEqual([])
    want(1080)
    choice.apply()
    expect(switches).toEqual([1080])
    expect(shown).toEqual([1080])
    await finish()
    expect(shown).toEqual([1080, undefined])
  })

  it('applies a quality picked while the player reconnects as soon as that is done', () => {
    const { choice, want, switches } = choiceFrom(2160)
    choice.hold()
    want(1440)
    choice.apply()
    want(1080)
    choice.apply()
    expect(switches).toEqual([])
    choice.release()
    expect(switches).toEqual([1080])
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
    const { choice, want, switches, shown, finish } = choiceFrom(2160)
    want(1080)
    choice.apply()
    choice.hold()
    choice.reset()
    expect(shown).toEqual([1080, undefined])
    await finish()
    expect(shown).toEqual([1080, undefined])
    want(720)
    choice.apply()
    expect(switches).toEqual([1080, 720])
  })
})
