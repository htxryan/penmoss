import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script, without types
import { generate, OUT } from '../scripts/build-runner.mjs';

describe('the runner’s page', () => {
  it('is src/runner.ts as it is now: run pnpm --filter @penmoss/plugin-runner build:runner when this fails', async () => {
    expect(readFileSync(OUT as string, 'utf8')).toBe(await (generate as () => Promise<string>)());
  });
});
