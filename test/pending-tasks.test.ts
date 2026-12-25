import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PendingTasks } from '#/tracer/pending-tasks'

describe('PendingTasks', () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.useFakeTimers()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('waits for tasks tracked while draining', async () => {
    const pending = new PendingTasks()
    const first = Promise.withResolvers<null>()
    const second = Promise.withResolvers<null>()
    let drained = false
    void pending.track(first.promise)

    const drain = pending.drain(1000).then(() => {
      drained = true
    })
    void pending.track(second.promise)
    first.resolve(null)
    await vi.advanceTimersByTimeAsync(0)
    expect(drained).toBe(false)

    second.resolve(null)
    await drain
    expect(warn).not.toHaveBeenCalled()
  })

  it('resolves when a tracked task rejects, leaving the error to the caller', async () => {
    const pending = new PendingTasks()
    const tracked = pending.track(Promise.reject(new Error('boom')))

    const drain = pending.drain(1000)

    await expect(tracked).rejects.toThrow(new Error('boom'))
    await expect(drain).resolves.toBeUndefined()
  })

  it('gives up after the timeout with a warning', async () => {
    const pending = new PendingTasks()
    void pending.track(Promise.withResolvers<null>().promise)

    const drain = pending.drain(1000)
    await vi.advanceTimersByTimeAsync(1000)
    await drain

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[PendingTasks] Drain timed out with 1 task(s) still pending'
    )
  })
})
