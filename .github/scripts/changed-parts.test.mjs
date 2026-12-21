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
      'apps/desktop/test/e2e/mac-keep-on-top.spec.ts',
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

  it('docs, the site, the relay and scripts ship nothing', () => {
    for (const file of [
      'docs/architecture.md',
      'site/src/pages/index.astro',
      'apps/relay/src/index.ts',
      'scripts/vm/desktop-test.sh',
      'apps/android/play/upload.mjs',
      'packages/test-kit/src/contracts.ts',
      '.claude/skills/penmoss-review/SKILL.md',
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
      'packages/analytics/src/events.ts',
      'packages/host-api/src/index.ts',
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
      browser: true,
      extension: true,
      dashboard: true,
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
      browser: false,
      extension: false,
      dashboard: false,
      ships: true,
    });
    assert.deepEqual(parts(['site/src/pages/index.astro']), {
      check: false,
      web: false,
      android: false,
      desktop: false,
      site: true,
      browser: false,
      extension: false,
      dashboard: false,
      ships: false,
    });
    // The model (A1537), like core, is in the web app, Android's page, the Mac app and the extension.
    assert.deepEqual(parts(['packages/model/src/note.ts']), {
      check: true,
      web: true,
      android: true,
      desktop: true,
      site: false,
      browser: true,
      extension: true,
      dashboard: true,
      ships: true,
    });
    assert.deepEqual(parts(['packages/cli/src/cli.ts']), {
      check: true,
      web: false,
      android: false,
      desktop: true,
      site: false,
      browser: false,
      extension: false,
      dashboard: false,
      ships: true,
    });
    // The browser app end to end (A1718): the web app's part, the relay, and the UI audit.
    for (const file of [
      'apps/web/src/App.tsx',
      'packages/core/src/ids.ts',
      'apps/relay/src/index.ts',
      'apps/relay/test/e2e/browser-app.spec.ts',
      'scripts/ui-audit.cjs',
      'taskfiles/relay.yml',
    ])
      assert.equal(parts([file]).browser, true, file);
    for (const file of [
      'apps/android/app/src/main/java/A.kt',
      'scripts/heavy.sh',
      'site/src/pages/index.astro',
    ])
      assert.equal(parts([file]).browser, false, file);
    assert.equal(parts(['apps/relay/src/index.ts']).web, false);
    // The usage dashboard's suite (PEN-137), which no job ran until PEN-402: the dashboard, the
    // analytics it reads, its Taskfile, and the web app's part, whose components it renders.
    for (const file of [
      'apps/telemetry-dashboard/src/worker.ts',
      'apps/telemetry-dashboard/test/e2e/dashboard.spec.ts',
      'apps/telemetry/src/index.ts',
      'taskfiles/telemetry.yml',
      'packages/ui/src/toast.css',
      'apps/web/src/App.tsx',
    ])
      assert.equal(parts([file]).dashboard, true, file);
    for (const file of [
      'apps/relay/src/index.ts',
      'apps/extension/src/popup.ts',
      'packages/cli/src/cli.ts',
    ])
      assert.equal(parts([file]).dashboard, false, file);
    assert.equal(parts(['apps/telemetry-dashboard/src/worker.ts']).ships, false);
  });
});

describe('path filters (A1727)', () => {
  const on = (file) =>
    Object.entries(parts([file]))
      .filter(([k, v]) => v && k !== 'ships')
      .map(([k]) => k)
      .sort()
      .join(' ');
  const ALL = 'android browser check dashboard desktop extension site web';

  it('runs only the jobs a shared file is used by', () => {
    for (const [file, jobs] of [
      // #298 changed the root Taskfile's lint task and ran the Android emulator for it.
      ['Taskfile.yml', 'check'],
      ['taskfiles/web.yml', 'browser check dashboard web'],
      ['taskfiles/desktop.yml', 'check desktop'],
      ['taskfiles/android.yml', 'android check'],
      ['taskfiles/site.yml', 'check site'],
      ['taskfiles/relay.yml', 'browser check'],
      ['taskfiles/extension.yml', 'check extension'],
      ['taskfiles/telemetry.yml', 'check dashboard'],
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
      ['.github/actions/browser-suite/action.yml', 'browser check dashboard extension site web'],
      ['.github/actions/android-toolchain/action.yml', 'android check'],
      ['.github/scripts/android-emulator.sh', 'android check'],
      ['eslint.config.js', 'check'],
      ['stylelint.config.js', 'check'],
      ['.prettierrc.json', 'check'],
      ['scripts/docs-style.mjs', 'check'],
      ['scripts/ports.mjs', 'browser check dashboard desktop site web'],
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
      const ifLine = /\n {4}if:([^\n]+)/.exec(block)?.[1];
      if (!ifLine) continue;
      const gates = [...ifLine.matchAll(/needs\.pick\.outputs\.([\w-]+) == 'true'/g)].map(
        (m) => m[1],
      );
      if (gates.length === 0) continue;
      for (const [, task] of block.matchAll(/\btask ([a-z][\w:-]*)/g)) {
        const file = definedIn.get(task);
        if (!file) continue;
        const p = parts([file]);
        assert.equal(
          gates.some((gate) => p[output[gate] ?? gate]),
          true,
          `${task} (${file}) for ${gates.join(' | ')}`,
        );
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
      'extension.yml',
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

  it('runs the browser app, the extension and the dashboard end to end, headless on a hosted runner, when changed (A1718, A1900, PEN-402)', () => {
    for (const part of ['browser', 'extension', 'dashboard'])
      assert.match(
        job('pick'),
        new RegExp(`${part}: \\$\\{\\{ steps\\.changes\\.outputs\\.${part} \\}\\}`),
      );
    const app = job('browser-app');
    assert.match(
      app,
      /\n {4}if: needs\.pick\.outputs\.browser == 'true' \|\| needs\.pick\.outputs\.extension == 'true' \|\| needs\.pick\.outputs\.dashboard == 'true'\n/,
    );
    assert.match(app, /task dashboard:e2e/);
    assert.match(app, /\n {4}runs-on: ubuntu-latest\n/);
    assert.match(app, /task relay:e2e:run/);
    assert.match(app, /task extension:e2e:run/);
    assert.match(app, /penmoss-extension-chrome\.zip/);
    assert.match(app, /penmoss-extension-firefox\.zip/);
  });

  it('passes on every part the script reports, and every job reads a part pick has (PEN-402)', () => {
    const pick = job('pick');
    const written = pick.slice(pick.indexOf('{\n'), pick.indexOf('>> "$GITHUB_OUTPUT"'));
    const outputs = new Map(
      [...pick.matchAll(/\n {6}([\w-]+): \$\{\{ steps\.changes\.outputs\.(\w+) \}\}/g)].map((m) => [
        m[2],
        m[1],
      ]),
    );
    for (const part of Object.keys(parts([]))) {
      // #420 added the dashboard part and its output but never wrote it, so the job never ran it.
      assert.match(written, new RegExp(`echo "${part}=\\$${part}"`), `pick writes ${part}`);
      assert.ok(outputs.has(part), `pick outputs ${part}`);
    }
    const declared = new Set(outputs.values());
    for (const [, name] of ci.matchAll(/needs\.pick\.outputs\.([\w-]+)/g))
      assert.ok(declared.has(name), `pick has no output ${name}`);
  });

  it('main publishes a build only when it ships', () => {
    for (const name of ['android-release', 'mac-release']) {
      const j = job(name);
      assert.match(j, /needs\.pick\.outputs\.ships == 'true'/, name);
      assert.match(j, /needs: \[pick, /, name);
    }
  });
});

describe('every Playwright suite runs in CI (PEN-402)', () => {
  const root = path.join(here, '..', '..');
  /** What a YAML file runs: without its comments and tasks' descriptions, which name tasks too. */
  const commands = (text) =>
    text
      .split('\n')
      .filter((line) => !/^\s*(#|desc:)/.test(line))
      .join('\n');
  const ci = commands(readFileSync(CI, 'utf8'));

  /** Each task's directory and command lines, by name, from every Taskfile. */
  const tasks = new Map();
  for (const file of [
    'Taskfile.yml',
    ...readdirSync(path.join(root, 'taskfiles')).map((f) => `taskfiles/${f}`),
  ]) {
    const text = commands(readFileSync(path.join(root, file), 'utf8'));
    const heads = [...text.matchAll(/^ {2}([a-z][\w:-]*):$/gm)];
    heads.forEach((m, i) => {
      const body = text.slice(m.index, heads[i + 1]?.index);
      tasks.set(m[1], { dir: /^ {4}dir: (\S+)$/m.exec(body)?.[1] ?? '.', body });
    });
  }

  /** Where each workspace package is, by name. */
  const packages = new Map();
  for (const dir of ['apps', 'packages']) {
    for (const name of readdirSync(path.join(root, dir))) {
      try {
        const pkg = JSON.parse(readFileSync(path.join(root, dir, name, 'package.json'), 'utf8'));
        packages.set(pkg.name, `${dir}/${name}`);
      } catch {
        // Not a package.
      }
    }
  }
  packages.set('@penmoss/site', 'site');

  /** The config and projects of each Playwright run in these command lines, run from dir. */
  function playwrightRuns(text, dir) {
    const runs = [];
    for (const line of text.split('\n').filter((l) => /playwright test\b/.test(l))) {
      const filter = /pnpm --filter (\S+) exec playwright test/.exec(line)?.[1];
      const from = filter ? packages.get(filter) : dir;
      assert.ok(from, line);
      const config = /--config (\S+)/.exec(line)?.[1] ?? 'playwright.config.ts';
      runs.push({
        config: path.posix.normalize(`${from}/${config}`),
        projects: [...line.matchAll(/--project=([\w-]+)/g)].map((m) => m[1]),
      });
    }
    return runs;
  }

  /** Every Playwright run CI makes: its own command lines, and the tasks it calls, all the way down. */
  const runs = playwrightRuns(ci, '.');
  const seen = new Set();
  const queue = [...ci.matchAll(/\btask ([a-z][\w:-]*)/g)].map((m) => m[1]);
  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name) || !tasks.has(name)) continue;
    seen.add(name);
    const { dir, body } = tasks.get(name);
    runs.push(...playwrightRuns(body, dir));
    for (const m of body.matchAll(/(?:\btask|\{\{\.TASK_EXE\}\}|- task:) ([a-z][\w:-]*)/g))
      queue.push(m[1]);
  }

  /** apps/web's projects no job runs, and why that is fine. */
  const elsewhere = {
    'apps/web/playwright.config.ts': {
      // The same spec as apps/telemetry-dashboard's own config, which the Browser app job runs.
      dashboard: 'apps/telemetry-dashboard/test/e2e/playwright.config.ts',
      // Proof videos of the site; its suite is site/playwright.config.ts, the Site job's.
      site: 'site/playwright.config.ts',
    },
  };

  const configs = spawnSync('git', ['ls-files', '*playwright.config.*'], {
    cwd: root,
    encoding: 'utf8',
  })
    .stdout.trim()
    .split('\n');

  it('finds the suites and what CI runs', () => {
    assert.ok(configs.length >= 6, configs.join(' '));
    assert.ok(runs.length >= 6, JSON.stringify(runs));
  });

  for (const config of configs) {
    it(`fails ${config}'s run on a test that passes only on its retry`, () => {
      // A retry that passes hid 33 flaky runs of 12 tests in 79 CI runs (PEN-402).
      assert.match(readFileSync(path.join(root, config), 'utf8'), /\n\s*failOnFlakyTests: isCI,\n/);
    });

    it(`runs every project of ${config}`, () => {
      const text = readFileSync(path.join(root, config), 'utf8');
      // A config without projects runs its tests as one.
      const named = [...text.matchAll(/\bname: '([\w-]+)'/g)].map((m) => m[1]);
      const projects = named.length > 0 ? named : ['(the config)'];
      const mine = runs.filter((r) => r.config === config);
      assert.ok(mine.length > 0, `no CI job runs ${config}`);
      for (const project of projects) {
        if (mine.some((r) => r.projects.length === 0 || r.projects.includes(project))) continue;
        const other = elsewhere[config]?.[project];
        assert.ok(other, `no CI job runs ${config}'s ${project} project`);
        assert.ok(
          runs.some((r) => r.config === other),
          `${config}'s ${project} project runs as ${other}, which no CI job runs`,
        );
      }
    });
  }
});
