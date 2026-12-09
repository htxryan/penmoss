// Which parts a change touches (A1095) and whether it ships (A1349, PEN-128):
// .github/scripts/changed-parts.sh on file lists, and the ci.yml jobs that use it. Part of
// `task workflows:test`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, 'changed-parts.sh');
const CI = path.join(here, '..', 'workflows', 'ci.yml');

/** The parts the script reports for these changed files. */
function parts(files, args = []) {
  const r = spawnSync('bash', [SCRIPT, ...args], {
    input: files.join('\n') + '\n',
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(
    r.stdout
      .trim()
      .split('\n')
      .map((line) => line.split('='))
      .map(([k, v]) => [k, v === 'true']),
  );
}

describe('what ships', () => {
  it("a merge of CI, the Taskfile or the lint configs ships nothing (build-1292's #171)", () => {
    const p = parts([
      '.github/workflows/ci.yml',
      '.github/scripts/runner-policy.mjs',
      '.github/actions/setup/action.yml',
      'Taskfile.yml',
      'taskfiles/android.yml',
      'docs/ci.md',
      'docs/decisions.md',
    ]);
    assert.equal(p.ships, false);
    assert.equal(p.desktop, true);
    assert.equal(p.android, true);
    for (const file of [
      'package.json',
      'eslint.config.js',
      '.prettierrc.json',
      'pnpm-workspace.yaml',
      '.node-version',
    ]) {
      assert.equal(parts([file]).ships, false, file);
    }
  });

  it("a merge of tests alone tests the apps, and ships nothing (build-1278's #159)", () => {
    const tests = [
      'apps/web/test/unit/engine-host.test.ts',
      'apps/desktop/test/e2e/mac-window.spec.ts',
      'apps/android/editor/test/git-page.test.ts',
      'packages/cli/test/notebook.test.ts',
      'packages/editor/src/lists.test.ts',
      'apps/android/app/src/test/java/app/penmoss/SyncTest.kt',
      'apps/android/app/src/androidTest/java/app/penmoss/TypingInstrumentedTest.kt',
      'apps/web/playwright.config.ts',
      'packages/core/vitest.config.ts',
      'apps/desktop/test/fixtures/notes/a.md',
    ];
    for (const file of tests) assert.equal(parts([file]).ships, false, file);
    const p = parts(tests);
    assert.equal(p.desktop, true);
    assert.equal(p.web, true);
  });

  it('docs, the site, the factory, the relay and scripts ship nothing', () => {
    for (const file of [
      'docs/architecture.md',
      'site/src/pages/index.astro',
      'tools/factory/src/run.ts',
      'apps/relay/src/index.ts',
      'scripts/vm/desktop-test.sh',
      'apps/android/play/upload.mjs',
      '.claude/skills/factory-foreman/SKILL.md',
    ]) {
      assert.equal(parts([file]).ships, false, file);
    }
  });

  it('what the apps are built from ships: their source, their build configuration, and the lockfile', () => {
    for (const file of [
      'apps/desktop/src/main.ts',
      'apps/desktop/electron-builder.config.cjs',
      'apps/desktop/scripts/cli-bundle.mjs',
      'apps/web/src/App.tsx',
      'apps/web/package.json',
      'packages/editor/src/lists.ts',
      'packages/model/src/note.ts',
      'packages/ui/src/toast.css',
      'packages/cli/src/cli.ts',
      'packages/embed/src/manifest.ts',
      'apps/android/app/src/main/java/app/penmoss/MainActivity.kt',
      'apps/android/app/build.gradle.kts',
      'apps/android/editor/src/page.ts',
      'pnpm-lock.yaml',
    ]) {
      assert.equal(parts([file]).ships, true, file);
    }
  });

  it('a plug-in, the plug-in system or its runner tests every app and ships (PEN-296)', () => {
    for (const file of [
      'plugins/excalidraw/src/app.tsx',
      'plugins/pages/penmoss-plugin.json',
      'plugins/excalidraw/fonts/Liberation/LiberationSans-Regular.woff2',
      'packages/plugins/src/manifest.ts',
      'packages/plugin-runner/src/runner.ts',
    ]) {
      const p = parts([file]);
      for (const part of ['check', 'web', 'android', 'desktop', 'browser', 'ships']) {
        assert.equal(p[part], true, `${file}: ${part}`);
      }
    }
    // Their tests test the apps, and ship nothing.
    const tests = parts([
      'plugins/excalidraw/test/app.test.ts',
      'packages/plugins/test/manifest.test.ts',
    ]);
    assert.equal(tests.android, true);
    assert.equal(tests.ships, false);
  });

  it('one shipping file among CI and test changes ships the build', () => {
    const p = parts([
      '.github/workflows/ci.yml',
      'apps/web/test/e2e/a.spec.ts',
      'apps/web/src/App.tsx',
    ]);
    assert.equal(p.ships, true);
  });

  it('a list GitHub could not give ships, as it builds everything', () => {
    assert.deepEqual(parts([], ['--all']), {
      check: true,
      web: true,
      android: true,
      desktop: true,
      site: true,
      factory: true,
      browser: true,
      ships: true,
    });
  });

  it('an empty list runs and ships nothing', () => {
    const p = parts([]);
    assert.ok(Object.values(p).every((v) => v === false));
  });

  it('keeps which jobs a change runs (A1095)', () => {
    assert.deepEqual(parts(['apps/android/app/src/main/java/A.kt']), {
      check: false,
      web: false,
      android: true,
      desktop: false,
      site: false,
      factory: false,
      browser: false,
      ships: true,
    });
    assert.deepEqual(parts(['site/src/pages/index.astro']), {
      check: false,
      web: false,
      android: false,
      desktop: false,
      site: true,
      factory: false,
      browser: false,
      ships: false,
    });
    // The model (A1537), like core, is in the web app, Android's page and the Mac app.
    assert.deepEqual(parts(['packages/model/src/note.ts']), {
      check: true,
      web: true,
      android: true,
      desktop: true,
      site: false,
      factory: false,
      browser: true,
      ships: true,
    });
    assert.deepEqual(parts(['packages/cli/src/cli.ts']), {
      check: true,
      web: false,
      android: false,
      desktop: true,
      site: false,
      factory: false,
      browser: false,
      ships: true,
    });
    // The factory: Check and the Factory UI's page check, and nothing ships (A1519).
    assert.deepEqual(parts(['tools/factory/src/ui/page.ts']), {
      check: true,
      web: false,
      android: false,
      desktop: false,
      site: false,
      factory: true,
      browser: false,
      ships: false,
    });
    // What every job builds from runs the Factory UI too; an app's source doesn't.
    for (const file of ['pnpm-lock.yaml', '.github/workflows/ci.yml', 'scripts/ports.mjs'])
      assert.equal(parts([file]).factory, true, file);
    for (const file of ['apps/web/src/App.tsx', 'packages/core/src/ids.ts', 'Taskfile.yml'])
      assert.equal(parts([file]).factory, false, file);

    // The browser app end to end (A1718): the web app's part, the relay, and the UI audit.
    for (const file of [
      'apps/web/src/App.tsx',
      'packages/core/src/ids.ts',
      'apps/relay/src/index.ts',
      'apps/relay/test/e2e/browser-app.spec.ts',
      'tools/factory/sandbox/ui-audit.cjs',
      'taskfiles/relay.yml',
    ])
      assert.equal(parts([file]).browser, true, file);
    for (const file of [
      'apps/android/app/src/main/java/A.kt',
      'tools/factory/src/run.ts',
      'site/src/pages/index.astro',
    ])
      assert.equal(parts([file]).browser, false, file);
    assert.equal(parts(['apps/relay/src/index.ts']).web, false);
  });
});

describe('path filters (A1727)', () => {
  const on = (file) =>
    Object.entries(parts([file]))
      .filter(([k, v]) => v && k !== 'ships')
      .map(([k]) => k)
      .sort()
      .join(' ');
  const ALL = 'android browser check desktop factory site web';

  it('runs only the jobs a shared file is used by', () => {
    for (const [file, jobs] of [
      // #298 changed the root Taskfile's lint task and ran the Android emulator for it.
      ['Taskfile.yml', 'check'],
      ['taskfiles/web.yml', 'browser check web'],
      ['taskfiles/desktop.yml', 'check desktop'],
      ['taskfiles/android.yml', 'android check'],
      ['taskfiles/site.yml', 'check site'],
      ['taskfiles/relay.yml', 'browser check'],
      ['taskfiles/factory.yml', 'check'],
      ['taskfiles/telemetry.yml', 'check'],
      ['taskfiles/brand.yml', 'check'],
      ['.github/workflows/ci.yml', ALL],
      ['.github/actions/setup/action.yml', ALL],
      ['tsconfig.base.json', ALL],
      ['package.json', ALL],
      ['.github/workflows/release.yml', 'check'],
      ['.github/workflows/site.yml', 'check'],
      ['.github/scripts/runner-policy.mjs', 'check'],
      ['.github/scripts/required-checks.mjs', 'check'],
      ['.github/actions/release-setup/action.yml', 'check'],
      ['.github/actions/browser-suite/action.yml', 'browser check factory site web'],
      ['.github/actions/android-toolchain/action.yml', 'android check'],
      ['.github/scripts/android-emulator.sh', 'android check'],
      ['eslint.config.js', 'check'],
      ['stylelint.config.js', 'check'],
      ['.prettierrc.json', 'check'],
      ['scripts/docs-style.mjs', 'check'],
      ['scripts/ports.mjs', 'browser check desktop factory site web'],
      ['scripts/lucide-android.mjs', 'android check'],
    ])
      assert.equal(on(file), jobs, file);
  });

  const root = path.join(here, '..', '..');
  /** The Taskfile that defines each task, by name. */
  const definedIn = new Map();
  for (const file of [
    'Taskfile.yml',
    ...readdirSync(path.join(root, 'taskfiles')).map((f) => `taskfiles/${f}`),
  ]) {
    for (const m of readFileSync(path.join(root, file), 'utf8').matchAll(/^ {2}([a-z][\w:-]*):$/gm))
      definedIn.set(m[1], file);
  }

  it('turns on each job when the Taskfile its tasks are in changes', () => {
    const ci = readFileSync(CI, 'utf8');
    const output = { 'android-app': 'android' };
    let checked = 0;
    for (const block of ci.split(/\n(?= {2}[a-z][\w-]*:\n)/)) {
      const gate = /\n {4}if: .*?needs\.pick\.outputs\.([\w-]+) == 'true'/.exec(block)?.[1];
      if (!gate) continue;
      for (const [, task] of block.matchAll(/\btask ([a-z][\w:-]*)/g)) {
        const file = definedIn.get(task);
        if (!file) continue;
        assert.equal(parts([file])[output[gate] ?? gate], true, `${task} (${file}) for ${gate}`);
        checked++;
      }
    }
    assert.ok(checked >= 6, `${checked} tasks checked`);
  });

  it('knows every Taskfile in taskfiles/', () => {
    assert.deepEqual(readdirSync(path.join(root, 'taskfiles')).sort(), [
      'android.yml',
      'brand.yml',
      'desktop.yml',
      'factory.yml',
      'relay.yml',
      'site.yml',
      'telemetry.yml',
      'web.yml',
    ]);
  });
});

describe('ci.yml', () => {
  const ci = readFileSync(CI, 'utf8');
  const job = (name) => {
    const start = ci.indexOf(`\n  ${name}:\n`);
    assert.ok(start > 0, name);
    const next = ci.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/);
    return ci.slice(start, next < 0 ? undefined : start + 1 + next);
  };

  it("pick's classifier is the script, and pick reports ships", () => {
    const pick = job('pick');
    assert.match(pick, /bash \.github\/scripts\/changed-parts\.sh/);
    assert.match(pick, /ships: \$\{\{ steps\.changes\.outputs\.ships \}\}/);
    assert.match(pick, /sparse-checkout: \.github\/scripts/);
  });

  it('runs the Factory UI page check, headless on a hosted runner, when the factory changed (A1519)', () => {
    assert.match(job('pick'), /factory: \$\{\{ steps\.changes\.outputs\.factory \}\}/);
    const ui = job('factory-ui');
    assert.match(ui, /\n {4}if: needs\.pick\.outputs\.factory == 'true'\n/);
    assert.match(ui, /\n {4}runs-on: ubuntu-latest\n/);
    assert.match(ui, /package: '@penmoss\/factory'/);
    assert.match(ui, /run: pnpm --filter @penmoss\/factory e2e\n/);
  });

  it('runs the browser app end to end, headless on a hosted runner, when it changed (A1718)', () => {
    assert.match(job('pick'), /browser: \$\{\{ steps\.changes\.outputs\.browser \}\}/);
    const app = job('browser-app');
    assert.match(app, /\n {4}if: needs\.pick\.outputs\.browser == 'true'\n/);
    assert.match(app, /\n {4}runs-on: ubuntu-latest\n/);
    assert.match(app, /package: '@penmoss\/relay'/);
    assert.match(app, /run: task relay:e2e:run\n/);
  });

  it('main publishes a build only when it ships', () => {
    for (const name of ['android-release', 'mac-release']) {
      const j = job(name);
      assert.match(j, /needs\.pick\.outputs\.ships == 'true'/, name);
      assert.match(j, /needs: \[pick, /, name);
    }
  });
});
