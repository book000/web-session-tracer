import fs from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeBrowser, FakePage, makeTarget, makeTempDir } from './fakes'

const connect = vi.hoisted(() => vi.fn())

vi.mock('puppeteer-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('puppeteer-core')>()),
  default: { connect },
}))

describe('main', () => {
  let baseDir: string
  let browser: FakeBrowser
  let signals: Map<string | symbol, () => void>
  let exit: ReturnType<typeof vi.spyOn>
  let log: ReturnType<typeof vi.spyOn>
  let error: ReturnType<typeof vi.spyOn>

  /** Runs the entry point, which calls main() on import. */
  const run = async (): Promise<void> => {
    await import('#/main')
  }

  const started = async (): Promise<void> => {
    await run()
    await vi.waitFor(() => {
      expect(signals.size).toBe(2)
    })
  }

  beforeEach(async () => {
    vi.resetModules()
    baseDir = await makeTempDir()
    vi.stubEnv('SESSION_DIR', baseDir)
    vi.stubEnv('CHROME_URL', 'http://chrome:9222')
    browser = new FakeBrowser()
    connect.mockReset()
    connect.mockResolvedValue(browser.asBrowser())
    signals = new Map()
    vi.spyOn(process, 'on').mockImplementation((event, listener) => {
      signals.set(event, listener as () => void)
      return process
    })
    exit = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never)
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await fs.rm(baseDir, { recursive: true, force: true })
  })

  it('connects to the configured Chrome and starts a session', async () => {
    await started()

    expect(connect).toHaveBeenCalledWith({
      browserURL: 'http://chrome:9222',
      defaultViewport: null,
    })
    expect(await fs.readdir(baseDir)).toHaveLength(1)
    expect(exit).not.toHaveBeenCalled()
  })

  it.each(['SIGINT', 'SIGTERM'])(
    'shuts down once and exits 0 on %s',
    async (signal) => {
      await started()

      signals.get(signal)?.()
      signals.get(signal)?.()

      await vi.waitFor(() => {
        expect(exit).toHaveBeenCalledExactlyOnceWith(0)
      })
      expect(browser.disconnect).toHaveBeenCalledOnce()
      expect(log).toHaveBeenCalledWith(`[Main] Shutting down (${signal})`)
    }
  )

  it('finishes the session before disconnecting from Chrome', async () => {
    const page = new FakePage()
    const detached = Promise.withResolvers<undefined>()
    page.cdp.detach.mockReturnValue(detached.promise)
    browser = new FakeBrowser([makeTarget(page)])
    connect.mockResolvedValue(browser.asBrowser())
    await started()

    signals.get('SIGTERM')?.()
    await vi.waitFor(() => {
      expect(page.cdp.detach).toHaveBeenCalled()
    })
    expect(browser.disconnect).not.toHaveBeenCalled()

    detached.resolve(undefined)
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledExactlyOnceWith(0)
    })
    expect(browser.disconnect).toHaveBeenCalledOnce()
  })

  it('exits 1 when shutdown fails', async () => {
    const failure = new Error('disconnect failed')
    browser.disconnect.mockRejectedValue(failure)
    await started()

    signals.get('SIGTERM')?.()

    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledExactlyOnceWith(1)
    })
    expect(error).toHaveBeenCalledWith('[Main] Shutdown error:', failure)
  })

  it('exits 1 when Chrome is unreachable', async () => {
    const failure = new Error('ECONNREFUSED')
    connect.mockRejectedValue(failure)

    await run()

    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledExactlyOnceWith(1)
    })
    expect(error).toHaveBeenCalledWith('[Main] Fatal error:', failure)
  })
})
