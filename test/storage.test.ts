import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionStorage } from '#/storage'
import type { NavigationEvent, NetworkEvent, OpMutationRecord } from '#/types'

const metadata = {
  sessionId: 's1',
  startTime: '2026-01-02T03:04:05.000Z',
  chromeUrl: 'http://localhost:9222',
}

describe('SessionStorage', () => {
  let baseDir: string
  let storage: SessionStorage

  const read = (file: string): Promise<string> => fs.readFile(file, 'utf8')

  beforeEach(async () => {
    baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wst-storage-'))
    storage = new SessionStorage(baseDir, 's1')
  })

  afterEach(async () => {
    await fs.rm(baseDir, { recursive: true, force: true })
  })

  it('writes metadata.json and the ops directory on initialize', async () => {
    await storage.initialize(metadata)

    expect(await read(path.join(baseDir, 's1', 'metadata.json'))).toBe(
      JSON.stringify(metadata)
    )
    expect(await fs.readdir(path.join(baseDir, 's1', 'ops'))).toEqual([])
  })

  it('rejects writes before initialize', async () => {
    await expect(
      storage.createOpDir('s1-ev000001', 'main', 'click')
    ).rejects.toThrow(
      new Error('SessionStorage is not initialized. Call initialize() first.')
    )
  })

  it('numbers events sequentially within the session', () => {
    expect(storage.nextEventId()).toBe('s1-ev000001')
    expect(storage.nextEventId()).toBe('s1-ev000002')
  })

  it('names operation directories and counts them', async () => {
    await storage.initialize(metadata)

    const opDir = await storage.createOpDir('s1-ev000007', 'iframe', 'click')

    expect(opDir).toBe(path.join(baseDir, 's1', 'ops', 'ev000007-iframe-click'))
    expect(storage.opTotal).toBe(1)
  })

  it('rejects a directory name that escapes ops/', async () => {
    await storage.initialize(metadata)
    const opsDir = path.join(baseDir, 's1', 'ops')

    await expect(
      storage.createOpDir('s1-ev000001', 'main', '../../x')
    ).rejects.toThrow(
      new Error(
        `Operation directory name "ev000001-main-../../x" is not a direct child of "${opsDir}"`
      )
    )
    expect(storage.opTotal).toBe(0)
  })

  it('writes pretty JSON, appended JSONL and screenshots', async () => {
    await storage.initialize(metadata)
    const opDir = await storage.createOpDir('s1-ev000001', 'main', 'navigation')
    const event: NavigationEvent = {
      eventId: 's1-ev000001',
      sessionId: 's1',
      frameUrl: 'https://example.com/',
      timestamp: '2026-01-02T03:04:05.000Z',
      type: 'navigation',
      url: 'https://example.com/',
      frameType: 'main',
    }
    const mutation: OpMutationRecord = {
      timestamp: '2026-01-02T03:04:05.000Z',
      maxLevel: 2,
      changes: [],
    }
    const network: NetworkEvent = {
      ...event,
      type: 'network_finished',
      requestId: 'r1',
      encodedDataLength: 3,
    }

    await storage.writeOpEvent(opDir, event)
    await storage.writeOpSnapshot(opDir, { a: 1 })
    await storage.appendOpMutation(opDir, mutation)
    await storage.appendOpMutation(opDir, mutation)
    await storage.appendOpNetwork(opDir, network)
    const relative = await storage.writeOpScreenshot(
      opDir,
      'before',
      Buffer.from('png')
    )

    expect(await read(path.join(opDir, 'event.json'))).toBe(
      JSON.stringify(event, null, 2)
    )
    expect(await read(path.join(opDir, 'snapshot.json'))).toBe('{\n  "a": 1\n}')
    expect(await read(path.join(opDir, 'mutations.jsonl'))).toBe(
      `${JSON.stringify(mutation)}\n${JSON.stringify(mutation)}\n`
    )
    expect(await read(path.join(opDir, 'network.jsonl'))).toBe(
      `${JSON.stringify(network)}\n`
    )
    expect(relative).toBe('ops/ev000001-main-navigation/before.png')
    expect(await read(path.join(opDir, 'before.png'))).toBe('png')
  })
})
