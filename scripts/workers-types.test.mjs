import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkCompatibilityAgreement, stripJsonc } from './workers-types.mjs';

test('stripJsonc removes comments and trailing commas without mangling URLs inside strings', () => {
  const raw = `{
    // line comment
    "url": "https://mcp.penmoss.app/callback",
    /* block
       comment */
    "flags": ["nodejs_compat",],
  }`;
  assert.deepEqual(JSON.parse(stripJsonc(raw)), {
    url: 'https://mcp.penmoss.app/callback',
    flags: ['nodejs_compat'],
  });
});

test('all three repository Workers agree on compatibility_date and compatibility_flags', () => {
  const agreed = checkCompatibilityAgreement();
  assert.match(agreed.compatibilityDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(agreed.compatibilityFlags.includes('nodejs_compat'));
});

test('checkCompatibilityAgreement rejects a drifted compatibility_date or flag', () => {
  const dir = mkdtempSync(join(tmpdir(), 'penmoss-workers-types-'));
  try {
    mkdirSync(join(dir, 'a'));
    mkdirSync(join(dir, 'b'));
    writeFileSync(
      join(dir, 'a/wrangler.jsonc'),
      '{ "compatibility_date": "2026-10-19", "compatibility_flags": ["nodejs_compat"] }',
    );
    writeFileSync(
      join(dir, 'b/wrangler.jsonc'),
      '{ "compatibility_date": "2026-09-01", "compatibility_flags": ["nodejs_compat"] }',
    );
    assert.throws(
      () => checkCompatibilityAgreement(dir, [{ dir: 'a' }, { dir: 'b' }]),
      /differs from a\/wrangler\.jsonc/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
