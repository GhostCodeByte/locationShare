import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // See shared/vitest.config.ts - the shipped ESM build is broken.
      'libsodium-wrappers-sumo': require.resolve('libsodium-wrappers-sumo'),
      '@locshare/protocol/node': path.resolve(here, '../shared/src/crypto/nodeSodium.ts'),
      '@locshare/protocol': path.resolve(here, '../shared/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: 'forks',
  },
});
