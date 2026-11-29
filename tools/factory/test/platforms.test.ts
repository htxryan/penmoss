import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classify, proofPlatforms, ruleFor, SCOPE_RULES, scopeText } from '../src/platforms.ts';

const ALL = ['web', 'mac', 'android'];

describe('classify (Platform scope table)', () => {
  it.each([
    // Row: packages/**, lockfile, root config → all three
    [['packages/core/src/note.ts'], 'product', ALL],
    [['pnpm-lock.yaml'], 'product', ALL],
    [['package.json'], 'product', ALL],
    [['tsconfig.base.json'], 'product', ALL],
    [['Taskfile.yml'], 'ci-only', []],
    [['taskfiles/android.yml'], 'ci-only', []],
    // Row: apps/web/** → all three (Mac bundles the web build; Android imports its styles)
    [['apps/web/src/editor.tsx'], 'product', ALL],
    // The relay stands where apps/server stood: every client syncs through it
    [['apps/relay/src/index.ts'], 'product', ALL],
    // Row: apps/desktop/** → Mac only
    [['apps/desktop/src/main.ts'], 'product', ['mac']],
    // Row: apps/android/** → Android only
    [['apps/android/app/src/main/AndroidManifest.xml'], 'product', ['android']],
    // Row: docs/**, tasks/**, *.md only → docs-only
    [['docs/decisions.md', 'tasks/x.html', 'README.md', 'apps/web/NOTES.md'], 'docs-only', []],
    // Markdown test input is not prose: it goes with its tests (A1329)
    [['packages/core/test/fixtures/callouts.md'], 'ci-only', []],
    [['apps/web/test/e2e/data/note.md'], 'ci-only', []],
    // ... and a fixtures directory outside a test directory follows its own row
    [['packages/core/fixtures/callouts.md'], 'product', ALL],
    // Row: .github/**, tools/factory/** → ci-only
    [['.github/workflows/ci.yml'], 'ci-only', []],
    [['tools/factory/src/pick.ts', 'docs/factory.md'], 'ci-only', []],
    [['site/index.html'], 'ci-only', []],
    // Tests alone ship in no app → ci-only, wherever they are (A1329)
    [['packages/cli/test/notebook.test.ts'], 'ci-only', []],
    [['packages/core/test/support/checkout-ports.ts'], 'ci-only', []],
    [['apps/web/e2e/foo.spec.ts'], 'ci-only', []],
    [['apps/web/test/e2e/tooltip-delay.spec.ts', 'apps/web/test/unit/a.test.tsx'], 'ci-only', []],
    [['apps/desktop/test/e2e/x.spec.ts'], 'ci-only', []],
    [['apps/relay/test/sync.test.ts'], 'ci-only', []],
    [['apps/web/src/editor.test.tsx', 'packages/ui/src/__tests__/icon.ts'], 'ci-only', []],
    [
      ['apps/android/app/src/androidTest/java/app/penmoss/TypingInstrumentedTest.kt'],
      'ci-only',
      [],
    ],
    [['apps/android/app/src/test/java/app/penmoss/NoteTest.kt'], 'ci-only', []],
    [['apps/android/editor/test/page.test.mjs'], 'ci-only', []],
    // ... but a test beside the code it tests leaves that code's row standing
    [['apps/desktop/test/e2e/x.spec.ts', 'apps/desktop/src/main.ts'], 'product', ['mac']],
    [['packages/cli/test/notebook.test.ts', 'packages/cli/src/notebook.ts'], 'product', ALL],
    // A name that only looks like a test is code
    [['apps/web/src/testing.ts', 'packages/core/src/latest/a.ts'], 'product', ALL],
    [['packages/core/src/api.spec.json'], 'product', ALL],
    // The root scripts are tooling → ci-only (A1329) ...
    [['scripts/check-changed.sh'], 'ci-only', []],
    [['scripts/vm/desktop-test.sh', 'scripts/heavy.sh'], 'ci-only', []],
    [['scripts/brand-assets.mjs'], 'ci-only', []],
    // ... except the ports, which the web app's Vite config (its build) imports
    [['scripts/ports.mjs'], 'product', ALL],
    [['scripts/ports.d.mts'], 'product', ALL],
    // Unknown paths → all three
    [['some/new/thing.txt'], 'product', ALL],
    [['prototype/index.html'], 'product', ALL],
  ])('%j → %s %j', (paths, kind, platforms) => {
    expect(classify(paths)).toEqual({ kind, platforms });
  });

  it('unions platforms across paths, in a fixed order', () => {
    expect(classify(['apps/android/build.gradle.kts', 'apps/desktop/package.json'])).toEqual({
      kind: 'product',
      platforms: ['mac', 'android'],
    });
  });

  it('lets a product path win over docs and CI paths', () => {
    expect(classify(['docs/a.md', '.github/x.yml', 'apps/desktop/src/a.ts']).kind).toBe('product');
  });

  it('accepts ./-prefixed paths', () => {
    expect(ruleFor('./apps/desktop/a.ts')).toBe('mac');
  });

  it('does not treat a directory name prefix as the directory', () => {
    expect(ruleFor('apps/website/a.ts')).toBe('all');
    expect(ruleFor('docsite/a.ts')).toBe('all');
    expect(ruleFor('scriptsx/a.sh')).toBe('all');
    expect(ruleFor('packages/core/src/contest/a.ts')).toBe('all');
    expect(ruleFor('packages/core/src/e2ee/a.ts')).toBe('all');
  });
});

describe('proofPlatforms', () => {
  it('uses platform:* labels when present', () => {
    expect(
      proofPlatforms({ kind: 'product', platforms: ['web', 'mac', 'android'] }, ['web']),
    ).toEqual(['web']);
  });
  it('falls back to the classifier', () => {
    expect(proofPlatforms({ kind: 'product', platforms: ['mac'] }, null)).toEqual(['mac']);
  });
  it('needs no proof for docs-only or ci-only changes', () => {
    expect(proofPlatforms({ kind: 'docs-only', platforms: [] }, ['web'])).toEqual([]);
    expect(proofPlatforms({ kind: 'ci-only', platforms: [] }, null)).toEqual([]);
  });
});

describe("the build prompt's scope (A1254)", () => {
  it('states each rule as the classifier applies it', () => {
    for (const rule of SCOPE_RULES)
      expect(classify([rule.example]).platforms, rule.example).toEqual(rule.platforms);
  });
  it('tells an unlabelled card that the classifier, not the plan, sets the proof platforms', () => {
    const text = scopeText(null);
    expect(text).toContain('`packages/`, `apps/web/`');
    expect(text).toContain('web, Mac and Android');
    expect(text).toContain("even when the plan says a platform doesn't change");
    // A1329: a branch of tests alone needs no product proof.
    expect(text).toContain('Tests anywhere: files in a `test/`');
    expect(text).toContain('`scripts/ports.mjs` (the web build reads it)');
    expect(text).toContain('before you start');
  });
  it('names the labelled platforms as the only ones', () => {
    expect(scopeText(['web', 'mac'])).toContain('labelled for web, mac');
  });
});

/** CI's classifier, .github/scripts/changed-parts.sh, on these paths: which jobs run, and ships. */
function ciParts(paths: readonly string[]): Record<string, boolean> {
  const script = join(import.meta.dirname, '../../../.github/scripts/changed-parts.sh');
  const r = spawnSync('bash', [script], { input: `${paths.join('\n')}\n`, encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  return Object.fromEntries(
    r.stdout
      .trim()
      .split('\n')
      .map((line) => {
        const [key, value] = line.split('=');
        return [key ?? '', value === 'true'];
      }),
  );
}

/** The platforms CI tests for these paths, in the factory's names. */
const ciPlatforms = (parts: Record<string, boolean>) =>
  ALL.filter((p) => parts[{ web: 'web', mac: 'desktop', android: 'android' }[p] ?? p]);

// A9 (A1483): the factory's classifier decides which platforms need product proof, CI's which
// jobs run. They answer different questions, but must agree where both have an answer.
describe("the factory's classifier and CI's agree", { timeout: 30_000 }, () => {
  it.each([
    ['pnpm-lock.yaml'],
    ['package.json'],
    ['pnpm-workspace.yaml'],
    ['tsconfig.base.json'],
    ['.node-version'],
  ])('shared config %s puts every platform in scope, and CI runs every job', (path) => {
    expect(classify([path])).toEqual({ kind: 'product', platforms: ALL });
    expect(ciPlatforms(ciParts([path]))).toEqual(ALL);
  });

  it.each([
    ['Taskfile.yml'],
    ['eslint.config.js'],
    ['stylelint.config.js'],
    ['.prettierrc'],
    ['taskfiles/factory.yml'],
  ])('tooling %s needs no product proof, and CI runs Check alone (A1727)', (path) => {
    expect(classify([path]).kind).toBe('ci-only');
    const parts = ciParts([path]);
    expect(Object.entries(parts).filter(([, on]) => on)).toEqual([['check', true]]);
  });

  it.each([['docs/ci.md'], ['README.md'], ['apps/web/README.md'], ['docs/architecture.md']])(
    'docs %s need no proof, and CI runs no job',
    (path) => {
      expect(classify([path]).kind).toBe('docs-only');
      const parts = ciParts([path]);
      expect(Object.values(parts).some(Boolean)).toBe(false);
    },
  );

  it.each([
    ['apps/web/test/unit/editor.test.ts'],
    ['apps/desktop/test/e2e/menu-bar.spec.ts'],
    ['packages/core/src/note.test.ts'],
    ['apps/android/app/src/androidTest/java/app/penmoss/NoteTest.kt'],
  ])('test %s ships nothing: no product proof, and no release', (path) => {
    expect(classify([path]).kind).toBe('ci-only');
    expect(ciParts([path])['ships']).toBe(false);
  });

  it.each([
    ['apps/web/src/editor.tsx', ALL],
    ['packages/core/src/note.ts', ALL],
    ['apps/desktop/src/main.ts', ['mac']],
    ['apps/android/app/src/main/java/app/penmoss/Main.kt', ['android']],
  ])("an app's source %s: the same platforms, and it ships", (path, platforms) => {
    expect(classify([path])).toEqual({ kind: 'product', platforms });
    const parts = ciParts([path]);
    expect(ciPlatforms(parts)).toEqual(platforms);
    expect(parts['ships']).toBe(true);
  });

  it('differs on the relay on purpose: proof on every client, CI tests it in Check and the browser app (A1718)', () => {
    expect(classify(['apps/relay/src/index.ts'])).toEqual({ kind: 'product', platforms: ALL });
    expect(ciParts(['apps/relay/src/index.ts'])).toEqual({
      check: true,
      web: false,
      android: false,
      desktop: false,
      site: false,
      factory: false,
      browser: true,
      ships: false,
    });
  });
});
