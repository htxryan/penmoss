import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A `var(--…)` nobody defines is silent: the browser drops the whole declaration, and a button loses
 * its background or a label its size. Every custom property the app's own styles read without a
 * fallback is one something sets, in a stylesheet, a `style` or the theme's tokens.
 */
const ROOT = resolve(import.meta.dirname, '../../../..');
const SOURCES = ['apps/web/src', 'packages/ui/src', 'packages/editor/src'];

function filesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : filesIn(path);
    return /\.(css|tsx?)$/.test(entry.name) ? [path] : [];
  });
}

describe('custom properties', () => {
  it('are all defined where a style reads them without a fallback', () => {
    const files = SOURCES.flatMap((dir) => filesIn(join(ROOT, dir))).map((path) => ({
      path,
      text: readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
    }));
    const defined = new Set(
      files.flatMap(({ text }) => [
        ...[...text.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]),
        ...[...text.matchAll(/['"`](--[\w-]+)['"`]/g)].map((match) => match[1]),
      ]),
    );
    const missing = files.flatMap(({ path, text }) =>
      [...text.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)]
        .filter((match) => !defined.has(match[1]))
        .map((match) => `${relative(ROOT, path)}: ${match[1]}`),
    );
    expect(missing).toEqual([]);
  });
});
