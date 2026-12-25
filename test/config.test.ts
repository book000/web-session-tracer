import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getConfig } from '#/config'

const VARIABLES = [
  'CHROME_URL',
  'SESSION_DIR',
  'NETWORK_BUFFER_SIZE',
  'SCREENSHOT_ENABLED',
  'FULL_SNAPSHOT_ENABLED',
]

describe('getConfig', () => {
  beforeEach(() => {
    for (const name of VARIABLES) vi.stubEnv(name, undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns the documented defaults', () => {
    expect(getConfig()).toEqual({
      chromeUrl: 'http://localhost:9222',
      sessionDir: './sessions',
      networkBufferSize: 1000,
      screenshotEnabled: false,
      fullSnapshotEnabled: false,
    })
  })

  it('reads every setting from the environment', () => {
    vi.stubEnv('CHROME_URL', 'http://chrome:1234')
    vi.stubEnv('SESSION_DIR', '/data')
    vi.stubEnv('NETWORK_BUFFER_SIZE', '5')
    vi.stubEnv('SCREENSHOT_ENABLED', 'true')
    vi.stubEnv('FULL_SNAPSHOT_ENABLED', 'true')

    expect(getConfig()).toEqual({
      chromeUrl: 'http://chrome:1234',
      sessionDir: '/data',
      networkBufferSize: 5,
      screenshotEnabled: true,
      fullSnapshotEnabled: true,
    })
  })

  it.each(['abc', '0', '-1', ''])(
    'falls back to 1000 for NETWORK_BUFFER_SIZE=%j',
    (value) => {
      vi.stubEnv('NETWORK_BUFFER_SIZE', value)
      expect(getConfig().networkBufferSize).toBe(1000)
    }
  )

  it.each(['TRUE', '1', 'yes', ''])(
    'keeps boolean settings disabled for %j',
    (value) => {
      vi.stubEnv('SCREENSHOT_ENABLED', value)
      vi.stubEnv('FULL_SNAPSHOT_ENABLED', value)
      expect(getConfig().screenshotEnabled).toBe(false)
      expect(getConfig().fullSnapshotEnabled).toBe(false)
    }
  )
})
