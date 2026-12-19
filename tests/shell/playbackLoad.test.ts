import { describe, expect, it, vi } from 'vitest'
import { LOAD_RETRY_WAITS_MS, loadWithRetries } from '../../packages/shell/src/renderer/modules/watch/playbackLoad'

describe('loadWithRetries', () => {
  const noWait = (): Promise<void> => Promise.resolve()

  it('gives what the first try loads, without waiting', async () => {
    const wait = vi.fn(noWait)
    await expect(loadWithRetries(() => Promise.resolve('data'), () => true, wait)).resolves.toBe('data')
    expect(wait).not.toHaveBeenCalled()
  })

  it('tries two more times after a failure, waiting 1 and then 2 seconds', async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('net::ERR_CONNECTION_CLOSED'))
      .mockRejectedValueOnce(new Error('net::ERR_CONNECTION_CLOSED'))
      .mockResolvedValue('data')
    const wait = vi.fn(noWait)
    await expect(loadWithRetries(load, () => true, wait)).resolves.toBe('data')
    expect(load).toHaveBeenCalledTimes(3)
    expect(wait.mock.calls).toEqual([[1000], [2000]])
    expect(LOAD_RETRY_WAITS_MS).toEqual([1000, 2000])
  })

  it('fails with the last error once the third try fails', async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('first'))
      .mockRejectedValueOnce(new Error('second'))
      .mockRejectedValue(new Error('third'))
    await expect(loadWithRetries(load, () => true, noWait)).rejects.toThrow('third')
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('does not try again a load nobody waits for any more', async () => {
    const load = vi.fn().mockRejectedValue(new Error('closed'))
    await expect(loadWithRetries(load, () => false, noWait)).rejects.toThrow('closed')
    expect(load).toHaveBeenCalledTimes(1)
    let wanted = true
    const leaveWhileWaiting = (): Promise<void> => {
      wanted = false
      return Promise.resolve()
    }
    load.mockClear()
    await expect(loadWithRetries(load, () => wanted, leaveWhileWaiting)).rejects.toThrow('closed')
    expect(load).toHaveBeenCalledTimes(1)
  })
})
