import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  TargetType,
  type Browser,
  type CDPSession,
  type Page,
} from 'puppeteer-core'
import { vi } from 'vitest'
import type { TracerConfig } from '#/config'
import { SessionStorage } from '#/storage'

export function makeConfig(
  overrides: Partial<TracerConfig> = {}
): TracerConfig {
  return {
    chromeUrl: 'http://localhost:9222',
    sessionDir: './sessions',
    networkBufferSize: 1000,
    screenshotEnabled: false,
    fullSnapshotEnabled: false,
    ...overrides,
  }
}

export const makeTempDir = (): Promise<string> =>
  fs.mkdtemp(path.join(os.tmpdir(), 'wst-test-'))

export async function makeStorage(baseDir: string): Promise<SessionStorage> {
  const storage = new SessionStorage(baseDir, 's1')
  await storage.initialize({
    sessionId: 's1',
    startTime: '2026-01-02T03:04:05.000Z',
    chromeUrl: 'http://localhost:9222',
  })
  return storage
}

export async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(file, 'utf8')) as unknown
}

export async function readJsonLines(file: string): Promise<unknown[]> {
  const content = await fs.readFile(file, 'utf8')
  return content
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as unknown)
}

// Puppeteer's CDPSession, Page and Browser expose the on/emit API
// eslint-disable-next-line unicorn/prefer-event-target
export class FakeCdpSession extends EventEmitter {
  readonly send = vi.fn<(method: string, params?: unknown) => Promise<unknown>>(
    () => Promise.resolve({ documents: [], strings: [] })
  )

  readonly detach = vi.fn(() => Promise.resolve())

  asSession(): CDPSession {
    return this as unknown as CDPSession
  }
}

// eslint-disable-next-line unicorn/prefer-event-target
export class FakePage extends EventEmitter {
  readonly cdp = new FakeCdpSession()
  currentUrl = 'about:blank'
  /** The function registered as `window.__wstEvent` */
  sendEvent: (data: string) => Promise<void> = () =>
    Promise.reject(new Error('__wstEvent is not exposed'))

  private readonly frame = { url: () => this.currentUrl }

  readonly createCDPSession = vi.fn(() => Promise.resolve(this.cdp.asSession()))

  readonly exposeFunction = vi.fn(
    (_name: string, callback: (data: string) => Promise<void>) => {
      this.sendEvent = callback
      return Promise.resolve()
    }
  )

  readonly evaluateOnNewDocument = vi.fn(() => Promise.resolve())
  readonly evaluate = vi.fn(() => Promise.resolve())
  readonly screenshot = vi.fn(() =>
    Promise.resolve(new Uint8Array(Buffer.from('png')))
  )

  mainFrame(): { url: () => string } {
    return this.frame
  }

  url(): string {
    return this.currentUrl
  }

  asPage(): Page {
    return this as unknown as Page
  }
}

export function makeTarget(page: FakePage | null, type = TargetType.PAGE) {
  return {
    type: () => type,
    page: vi.fn(() => Promise.resolve(page?.asPage() ?? null)),
  }
}

// eslint-disable-next-line unicorn/prefer-event-target
export class FakeBrowser extends EventEmitter {
  readonly disconnect = vi.fn(() => Promise.resolve())

  constructor(private readonly existing: ReturnType<typeof makeTarget>[] = []) {
    super()
  }

  targets(): ReturnType<typeof makeTarget>[] {
    return this.existing
  }

  asBrowser(): Browser {
    return this as unknown as Browser
  }
}
