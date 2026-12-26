import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:workers': resolve(
        import.meta.dirname,
        'tests/helpers/cloudflare-workers-mock.ts'
      ),
    },
  },
});
