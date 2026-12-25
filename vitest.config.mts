import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // package.json maps "#/*" to dist/, but tests run against the sources
    alias: [
      {
        find: /^#\/(.*)$/,
        replacement: `${fileURLToPath(new URL('src', import.meta.url))}/$1`,
      },
    ],
  },
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      reporter: ['text'],
      thresholds: { lines: 99, branches: 86 },
    },
  },
})
