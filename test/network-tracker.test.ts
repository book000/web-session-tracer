import fs from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NetworkTracker } from '#/tracer/network-tracker'
import {
  FakeCdpSession,
  makeStorage,
  makeTempDir,
  readJsonLines,
} from './fakes'

const WALL_TIME = 1_700_000_000
const iso = (seconds: number): string => new Date(seconds * 1000).toISOString()

function request(requestId: string, extra: Record<string, unknown> = {}) {
  return {
    requestId,
    documentURL: 'https://example.com/',
    timestamp: 100,
    wallTime: WALL_TIME,
    request: {
      url: `https://example.com/${requestId}`,
      method: 'POST',
      headers: { a: 'b' },
      postData: 'body',
    },
    ...extra,
  }
}

const finished = (requestId: string) => ({
  requestId,
  timestamp: 102,
  encodedDataLength: 42,
})

describe('NetworkTracker', () => {
  let baseDir: string
  let opDir: string
  let currentOpDir: string | null
  let cdp: FakeCdpSession
  let tracker: NetworkTracker

  const records = async (): Promise<Record<string, unknown>[]> => {
    await tracker.drain(1000)
    return (await readJsonLines(`${opDir}/network.jsonl`)) as Record<
      string,
      unknown
    >[]
  }

  const setup = async (bufferSize = 10): Promise<void> => {
    const storage = await makeStorage(baseDir)
    opDir = await storage.createOpDir('s1-ev000001', 'main', 'navigation')
    currentOpDir = opDir
    cdp = new FakeCdpSession()
    tracker = new NetworkTracker(storage, bufferSize, () => currentOpDir)
    await tracker.setup(cdp.asSession())
  }

  beforeEach(async () => {
    baseDir = await makeTempDir()
    await setup()
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await fs.rm(baseDir, { recursive: true, force: true })
  })

  it('enables the Network domain with a bounded POST body', () => {
    expect(cdp.send).toHaveBeenCalledExactlyOnceWith('Network.enable', {
      maxPostDataSize: 65_536,
    })
  })

  it('records the request lifecycle with Unix timestamps', async () => {
    cdp.emit('Network.requestWillBeSent', request('r1'))
    cdp.emit('Network.responseReceived', {
      requestId: 'r1',
      timestamp: 101,
      response: {
        url: 'https://example.com/r1',
        status: 201,
        mimeType: 'text/plain',
        headers: { c: 'd' },
      },
    })
    cdp.emit('Network.loadingFinished', finished('r1'))

    const common = {
      sessionId: 's1',
      requestId: 'r1',
      frameUrl: 'https://example.com/',
      url: 'https://example.com/r1',
    }
    // Writes are not ordered against each other
    const written = await records()
    const sorted = written.toSorted((a, b) =>
      String(a.timestamp).localeCompare(String(b.timestamp))
    )
    expect(sorted).toMatchObject([
      {
        ...common,
        type: 'network_request',
        timestamp: iso(WALL_TIME),
        method: 'POST',
        headers: { a: 'b' },
        postData: 'body',
      },
      {
        ...common,
        type: 'network_response',
        timestamp: iso(WALL_TIME + 1),
        status: 201,
        mimeType: 'text/plain',
        headers: { c: 'd' },
      },
      {
        ...common,
        type: 'network_finished',
        timestamp: iso(WALL_TIME + 2),
        encodedDataLength: 42,
      },
    ])
  })

  it('uses the receive time and warns once without a time reference', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-03-04T05:06:07.000Z'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    cdp.emit('Network.loadingFinished', finished('unknown'))
    cdp.emit('Network.loadingFinished', finished('unknown2'))

    const written = await records()
    expect(written.map((record) => record.timestamp)).toEqual([
      '2026-03-04T05:06:07.000Z',
      '2026-03-04T05:06:07.000Z',
    ])
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[NetworkTracker] The CDP time reference (wallTime) is missing or invalid; using the receive time instead'
    )
  })

  it('reuses the latest offset when a request has an invalid wallTime', async () => {
    cdp.emit('Network.requestWillBeSent', request('r1'))
    cdp.emit(
      'Network.requestWillBeSent',
      request('r2', { timestamp: 105, wallTime: NaN })
    )

    const written = await records()
    const timestamps = written.map((record) => String(record.timestamp))
    expect(timestamps.toSorted((a, b) => a.localeCompare(b))).toEqual([
      iso(WALL_TIME),
      iso(WALL_TIME + 5),
    ])
  })

  it.each([
    [
      'evicted from the ring buffer',
      () => cdp.emit('Network.requestWillBeSent', request('r2')),
    ],
    ['failed', () => cdp.emit('Network.loadingFailed', { requestId: 'r1' })],
  ])('forgets a request that %s', async (_name, forget) => {
    await setup(1)
    cdp.emit('Network.requestWillBeSent', request('r1'))
    forget()
    cdp.emit('Network.loadingFinished', finished('r1'))

    const written = await records()
    const last = written.find((record) => record.type === 'network_finished')
    expect(last).toMatchObject({ url: '', frameUrl: '' })
  })

  it('drops events while there is no operation directory', async () => {
    currentOpDir = null
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    cdp.emit('Network.requestWillBeSent', request('r1'))
    await tracker.drain(1000)

    expect(await fs.readdir(opDir)).toEqual([])
    expect(error).not.toHaveBeenCalled()
  })

  it('logs a failed write instead of rejecting', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    currentOpDir = `${baseDir}/missing/dir`

    cdp.emit('Network.requestWillBeSent', request('r1'))
    await tracker.drain(1000)

    await vi.waitFor(() => {
      expect(error).toHaveBeenCalledWith(
        '[NetworkTracker] Failed to save the network event:',
        expect.objectContaining({ code: 'ENOENT' })
      )
    })
  })
})
