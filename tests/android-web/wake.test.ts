import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WAKE_LIMIT_MS, whenShown } from '../../packages/android-web/src/wake'

describe('whenShown', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function page(hidden: boolean): EventTarget & { hidden: boolean } {
    return Object.assign(new EventTarget(), { hidden })
  }

  it('is ready at once on a page that is awake', async () => {
    await expect(whenShown(page(false))).resolves.toBeUndefined()
  })

  it('waits until a resting page is woken', async () => {
    const resting = page(true)
    const ready = vi.fn()
    void whenShown(resting).then(ready)
    resting.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(ready).not.toHaveBeenCalled()
    resting.hidden = false
    resting.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(ready).toHaveBeenCalledTimes(1)
  })

  it('goes on after the limit when nothing wakes the page', async () => {
    const ready = vi.fn()
    void whenShown(page(true)).then(ready)
    await vi.advanceTimersByTimeAsync(WAKE_LIMIT_MS - 1)
    expect(ready).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(ready).toHaveBeenCalledTimes(1)
  })
})
