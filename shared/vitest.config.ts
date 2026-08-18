import { createRequire } from 'node:module';
import { defineConfig } from 'vitest/config';

// The published ESM build of libsodium-wrappers-sumo references a sibling .mjs
// that is not shipped, so point the bundler at the CJS build instead.
const require = createRequire(import.meta.url);
const sodiumCjs = require.resolve('libsodium-wrappers-sumo');

export default defineConfig({
  resolve: {
    alias: {
      'libsodium-wrappers-sumo': sodiumCjs,
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
