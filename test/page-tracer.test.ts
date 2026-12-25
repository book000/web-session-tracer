import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TracerConfig } from '#/config'
import type { SessionStorage } from '#/storage'
import { PageTracer } from '#/tracer/page-tracer'
import {
  FakePage,
  makeConfig,
  makeStorage,
  makeTempDir,
  readJson,
  readJsonLines,
} from './fakes'

const userAction = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    type: 'user_action',
    frameType: 'main',
    action: 'input',
    tagName: 'INPUT',
    elementId: 'user',
    className: 'c',
    value: 'alice',
    ...overrides,
  })

const rawChange = {
  mutationType: 'attributes',
  targetPath: '/html[1]/body[1]',
  addedNodes: [],
  removedNodes: [],
  attributeName: 'class',
  attributeValue: 'x',
  oldValue: null,
  characterData: null,
}

describe('PageTracer', () => {
  let baseDir: string
  let storage: SessionStorage
  let page: FakePage
  let tracer: PageTracer

  const ops = (): Promise<string[]> =>
    fs.readdir(path.join(storage.sessionDir, 'ops'))
  const opFile = (op: string, file: string): string =>
    path.join(storage.sessionDir, 'ops', op, file)

  const start = async (config: Partial<TracerConfig> = {}): Promise<void> => {
    tracer = new PageTracer(page.asPage(), storage, makeConfig(config))
    await tracer.start()
  }

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    baseDir = await makeTempDir()
    storage = await makeStorage(baseDir)
    page = new FakePage()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.rm(baseDir, { recursive: true, force: true })
  })

  it('records the already loaded page as a navigation with a snapshot', async () => {
    page.currentUrl = 'https://example.com/'

    await start()

    expect(await ops()).toEqual(['ev000001-main-navigation'])
    expect(
      await readJson(opFile('ev000001-main-navigation', 'event.json'))
    ).toMatchObject({
      eventId: 's1-ev000001',
      type: 'navigation',
      url: 'https://example.com/',
      frameType: 'main',
    })
    expect(
      await readJson(opFile('ev000001-main-navigation', 'snapshot.json'))
    ).toEqual({ documents: [], strings: [] })
  })

  it('masks password values in the stored snapshot', async () => {
    page.currentUrl = 'https://example.com/'
    page.cdp.send.mockResolvedValue({
      strings: ['INPUT', 'type', 'password', 'value', 'hunter2'],
      documents: [
        {
          nodes: { nodeName: [0], attributes: [[1, 2, 3, 4]] },
          layout: { text: [], styles: [] },
        },
      ],
    })

    await start()

    const file = opFile('ev000001-main-navigation', 'snapshot.json')
    expect(await fs.readFile(file, 'utf8')).not.toContain('hunter2')
  })

  it('tolerates a failed evaluate and an already exposed function', async () => {
    page.evaluate.mockRejectedValueOnce(new Error('navigating'))
    page.exposeFunction.mockRejectedValueOnce(new Error('already exists'))

    await expect(start()).resolves.toBeUndefined()
  })

  it('records main and subframe navigations, but not about:blank', async () => {
    await start()
    page.emit('framenavigated', page.mainFrame())
    page.currentUrl = 'https://example.com/'
    page.emit('framenavigated', page.mainFrame())
    page.emit('framenavigated', { url: () => 'https://ads.example/' })
    await tracer.stop()

    expect(await ops()).toEqual([
      'ev000001-main-navigation',
      'ev000002-iframe-navigation',
    ])
    // Only main-frame navigations are snapshotted
    expect(await fs.readdir(opFile('ev000002-iframe-navigation', '.'))).toEqual(
      ['event.json']
    )
  })

  it('saves a user action and appends later mutations and network events to it', async () => {
    page.currentUrl = 'https://example.com/'
    await start()

    await page.sendEvent(userAction({ key: 'a', action: 'keydown' }))
    await page.sendEvent(
      JSON.stringify({ type: 'mutation', changes: [rawChange] })
    )
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    page.cdp.emit('Network.loadingFailed', { requestId: 'none' })
    page.cdp.emit('Network.loadingFinished', {
      requestId: 'r1',
      timestamp: 1,
      encodedDataLength: 1,
    })
    await tracer.stop()

    const op = 'ev000002-main-keydown'
    expect(await readJson(opFile(op, 'event.json'))).toEqual({
      eventId: 's1-ev000002',
      sessionId: 's1',
      frameUrl: 'https://example.com/',
      timestamp: expect.any(String) as string,
      type: 'user_action',
      action: 'keydown',
      tagName: 'INPUT',
      elementId: 'user',
      className: 'c',
      value: 'alice',
      key: 'a',
    })
    expect(await readJsonLines(opFile(op, 'mutations.jsonl'))).toEqual([
      {
        timestamp: expect.any(String) as string,
        maxLevel: 3,
        changes: [
          {
            mutationType: 'attributes',
            targetPath: '/html[1]/body[1]',
            level: 3,
            attributeName: 'class',
            attributeValue: 'x',
            oldValue: null,
          },
        ],
      },
    ])
    expect(await readJsonLines(opFile(op, 'network.jsonl'))).toHaveLength(1)
  })

  it('discards mutations that arrive before any operation', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await start()

    await page.sendEvent(
      JSON.stringify({ type: 'mutation', changes: [rawChange] })
    )

    expect(await ops()).toEqual([])
    expect(error).not.toHaveBeenCalled()
  })

  it.each([
    [
      'not JSON',
      '{',
      'error',
      ['[PageTracer] Failed to parse the event JSON:', '{'],
    ],
    [
      'not an object',
      'null',
      'warn',
      ['[PageTracer] Ignored an invalid injected event: not an object'],
    ],
    [
      'a path-like action',
      userAction({ action: '../../x' }),
      'warn',
      [
        '[PageTracer] Ignored an invalid injected event:',
        'invalid action "../../x"',
      ],
    ],
    [
      'an unknown frameType',
      userAction({ frameType: '..' }),
      'warn',
      [
        '[PageTracer] Ignored an invalid injected event:',
        'invalid frameType ".."',
      ],
    ],
  ] as const)(
    'ignores an event that is %s',
    async (_name, data, level, log) => {
      const spy = vi.spyOn(console, level).mockImplementation(() => undefined)
      await start()

      await page.sendEvent(data)

      expect(await ops()).toEqual([])
      expect(spy).toHaveBeenCalledExactlyOnceWith(...log)
    }
  )

  it('logs instead of crashing on a malformed mutation payload', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await start()
    await page.sendEvent(userAction())

    await expect(
      page.sendEvent(JSON.stringify({ type: 'mutation', changes: [null] }))
    ).resolves.toBeUndefined()

    expect(error).toHaveBeenCalledExactlyOnceWith(
      '[PageTracer] Injected event handling error:',
      expect.any(TypeError)
    )
  })

  it('takes before and after screenshots and a snapshot of a click', async () => {
    await start({ screenshotEnabled: true, fullSnapshotEnabled: true })

    await page.sendEvent(userAction({ action: 'click' }))

    const op = 'ev000001-main-click'
    expect(await readJson(opFile(op, 'event.json'))).toMatchObject({
      screenshotBefore: `ops/${op}/before.png`,
      screenshotAfter: `ops/${op}/after.png`,
    })
    expect(await fs.readdir(opFile(op, '.'))).toEqual([
      'after.png',
      'before.png',
      'event.json',
      'snapshot.json',
    ])
  })

  it('still saves the action when screenshot and snapshot fail', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    page.screenshot.mockRejectedValue(new Error('no screen'))
    page.cdp.send.mockImplementation((method) =>
      method === 'DOMSnapshot.captureSnapshot'
        ? Promise.reject(new Error('no snapshot'))
        : Promise.resolve({})
    )
    await start({ screenshotEnabled: true, fullSnapshotEnabled: true })

    await page.sendEvent(userAction())

    expect(await fs.readdir(opFile('ev000001-main-input', '.'))).toEqual([
      'event.json',
    ])
    expect(warn.mock.calls.map(([message]) => String(message))).toEqual([
      '[PageTracer] Failed to take the after screenshot:',
      '[PageTracer] Failed to capture the DOM snapshot:',
    ])
  })

  it('waits for in-flight events on stop, then ignores new ones', async () => {
    const shot = Promise.withResolvers<Uint8Array<ArrayBuffer>>()
    page.screenshot.mockReturnValue(shot.promise)
    await start({ screenshotEnabled: true })
    const sent = page.sendEvent(userAction())
    let stopped = false

    const stop = tracer.stop().then(() => {
      stopped = true
    })
    await vi.waitFor(() => {
      expect(page.screenshot).toHaveBeenCalled()
    })
    expect(stopped).toBe(false)
    expect(page.cdp.detach).not.toHaveBeenCalled()

    shot.resolve(new Uint8Array(Buffer.from('png')))
    await stop
    await sent

    expect(await fs.readdir(opFile('ev000001-main-input', '.'))).toEqual([
      'after.png',
      'event.json',
    ])
    expect(page.cdp.detach).toHaveBeenCalledOnce()
    await page.sendEvent(userAction())
    expect(await ops()).toHaveLength(1)
  })
})
