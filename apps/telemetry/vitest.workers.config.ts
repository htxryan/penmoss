import { readFileSync } from 'node:fs';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { sharedTest, sqlAsTextPlugin } from '../../scripts/vitest-shared.mjs';

// The ingest Worker in workerd with a local D1 the migration is applied to before each file
// (test/apply-migrations.ts): batches, forgets, limits, the nightly cron and the named queries.
export default defineConfig(async () => ({
  plugins: [
    sqlAsTextPlugin(),
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      remoteBindings: false,
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations('./migrations'),
          // The config as written, so a test reads the rate limits it sets (PEN-177).
          TEST_WRANGLER: readFileSync('./wrangler.jsonc', 'utf8'),
        },
      },
    }),
  ],
  test: {
    ...sharedTest({ include: ['test/workers/**/*.test.ts'], env: false }),
    setupFiles: ['./test/apply-migrations.ts'],
  },
}));
