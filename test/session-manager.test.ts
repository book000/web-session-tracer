import fs from 'node:fs/promises'
import path from 'node:path'
import { TargetType } from 'puppeteer-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionManager } from '#/tracer/session-manager'
import {
  FakeBrowser,
  FakePage,
  makeConfig,
  makeTarget,
  makeTempDir,
  readJson,
} from './fakes'

describe('SessionManager', () => {
  let baseDir: string
  let error: ReturnType<typeof vi.spyOn>

  const manager = (browser: FakeBrowser): SessionManager =>
    new SessionManager(browser.asBrowser(), makeConfig({ sessionDir: baseDir }))

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    baseDir = await makeTempDir()
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await fs.rm(baseDir, { recursive: true, force: true })
  })

  it('creates a session named after the local start time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 0, 2, 3, 4, 5, 6))

    await manager(new FakeBrowser()).start()

    const session = 'session-20260102-030405006'
    expect(await fs.readdir(baseDir)).toEqual([session])
    expect(
      await readJson(path.join(baseDir, session, 'metadata.json'))
    ).toEqual({
      sessionId: session,
      startTime: new Date().toISOString(),
      chromeUrl: 'http://localhost:9222',
    })
  })

  it('traces existing and new page targets only', async () => {
    const existing = new FakePage()
    const worker = makeTarget(new FakePage(), TargetType.SERVICE_WORKER)
    const browser = new FakeBrowser([
      makeTarget(existing),
      makeTarget(null),
      worker,
    ])
    const session = manager(browser)
    await session.start()
    const added = new FakePage()

    browser.emit('targetcreated', makeTarget(added))
    browser.emit('targetcreated', worker)

    expect(existing.createCDPSession).toHaveBeenCalledOnce()
    await vi.waitFor(() => {
      expect(added.evaluate).toHaveBeenCalled()
    })
    expect(worker.page).not.toHaveBeenCalled()
    await session.stop()
    expect(existing.cdp.detach).toHaveBeenCalledOnce()
    expect(added.cdp.detach).toHaveBeenCalledOnce()
  })

  it('numbers operations uniquely across tabs', async () => {
    const pages = [new FakePage(), new FakePage()]
    for (const page of pages) page.currentUrl = 'https://example.com/'
    const browser = new FakeBrowser(pages.map((page) => makeTarget(page)))

    await manager(browser).start()

    const [session] = await fs.readdir(baseDir)
    expect(await fs.readdir(path.join(baseDir, session, 'ops'))).toEqual([
      'ev000001-main-navigation',
      'ev000002-main-navigation',
    ])
  })

  it('stops the tracer of a destroyed target once', async () => {
    const page = new FakePage()
    const target = makeTarget(page)
    const browser = new FakeBrowser([target])
    const session = manager(browser)
    await session.start()

    browser.emit('targetdestroyed', target)
    browser.emit('targetdestroyed', target)
    browser.emit('targetdestroyed', makeTarget(null))

    await vi.waitFor(() => {
      expect(page.cdp.detach).toHaveBeenCalledOnce()
    })
    await session.stop()
    expect(page.cdp.detach).toHaveBeenCalledOnce()
  })

  it('keeps tracing other tabs when one tracer fails to start', async () => {
    const broken = new FakePage()
    const failure = new Error('gone')
    broken.createCDPSession.mockRejectedValue(failure)
    const healthy = new FakePage()
    const browser = new FakeBrowser([makeTarget(broken), makeTarget(healthy)])

    await manager(browser).start()

    expect(healthy.evaluate).toHaveBeenCalled()
    expect(error).toHaveBeenCalledExactlyOnceWith(
      '[SessionManager] PageTracer start error:',
      failure
    )
  })

  it('logs a failure to attach to a new target', async () => {
    const browser = new FakeBrowser()
    await manager(browser).start()
    const failure = new Error('closed')
    const target = makeTarget(null)
    target.page.mockRejectedValue(failure)

    browser.emit('targetcreated', target)

    await vi.waitFor(() => {
      expect(error).toHaveBeenCalledExactlyOnceWith(
        '[SessionManager] Failed to attach to the new target:',
        failure
      )
    })
  })

  it('does not attach to targets created after stop', async () => {
    const browser = new FakeBrowser()
    const session = manager(browser)
    await session.start()
    await session.stop()
    const target = makeTarget(new FakePage())

    browser.emit('targetcreated', target)

    expect(target.page).not.toHaveBeenCalled()
  })
})
