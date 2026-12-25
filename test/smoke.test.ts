import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))

async function closedPort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  server.close()
  await once(server, 'close')
  return port
}

// Needs the compiled output; `pnpm test` runs tsc first.
describe('built dist/main.js', () => {
  it('loads and exits 1 when Chrome is unreachable', async () => {
    const env = {
      ...process.env,
      CHROME_URL: `http://127.0.0.1:${await closedPort()}`,
    }

    const result = await new Promise<{ code: unknown; stderr: string }>(
      (resolve) => {
        execFile(
          process.execPath,
          ['dist/main.js'],
          { cwd: root, env, timeout: 20_000 },
          (failure, _stdout, stderr) => {
            resolve({ code: failure?.code, stderr })
          }
        )
      }
    )

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('[Main] Fatal error:')
  }, 30_000)
})
