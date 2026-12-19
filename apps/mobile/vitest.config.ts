import { defineConfig } from 'vitest/config';

process.env.ROLLUP_SKIP_NODE_NATIVE = '1';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup.ts'],
  },
});
