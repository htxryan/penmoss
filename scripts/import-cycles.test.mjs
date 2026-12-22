import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { importCycles } from './import-cycles.mjs';

describe('import-cycles', () => {
  let dir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'penmoss-cycles-'));
    mkdirSync(join(dir, 'b'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  /** @param {Record<string, string>} files */
  const write = (files) => {
    for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text);
  };

  it('names the files that reach each other, through a folder and a re-export too', () => {
    write({
      'a.ts': "import { b } from './b';\nexport const a = b;",
      'b/index.ts': "export * from '../c';",
      'c.ts': "import type { a } from './a';\nexport const b = 1;",
      'd.ts': "import { a } from './a';",
      'self.ts': "import './self';",
    });
    assert.deepEqual(importCycles(dir), [['a.ts', 'b/index.ts', 'c.ts'], ['self.ts']]);
  });

  it('finds none where imports go one way', () => {
    write({ 'a.ts': "import './b';\nimport './c';", 'b/index.ts': "import '../c';", 'c.ts': '' });
    assert.deepEqual(importCycles(dir), []);
  });
});
