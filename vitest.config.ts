import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const root = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@aim/protocol': path.join(root, 'packages/protocol/src/index.ts'),
      '@aim/core': path.join(root, 'packages/core/src/index.ts'),
      '@aim/plugin-transport-p2p': path.join(root, 'packages/plugin-transport-p2p/src/index.ts'),
      '@aim/plugin-im': path.join(root, 'packages/plugin-im/src/index.ts'),
      '@aim/plugin-ai': path.join(root, 'packages/plugin-ai/src/index.ts'),
      '@aim/plugin-web': path.join(root, 'packages/plugin-web/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'lcov'],
      include: ['packages/*/src/**/*.ts'],
      exclude: [
        '**/types.ts',
        'packages/*/src/index.ts',
        'packages/cli/src/bin.ts',
        'packages/cli/src/desktop-daemon.ts',
      ],
    },
  },
})
