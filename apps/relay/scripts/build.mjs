#!/usr/bin/env node
/**
 * Builds and deploys the relay with its version in it (PEN-195, A1700).
 *
 *   node scripts/build.mjs deploy [wrangler args]  Ryan's relay: wrangler deploy --env penmoss.
 *   node scripts/build.mjs template <dir>          The template htxryan/penmoss-relay holds: the
 *                                                  bundled Worker and the files the Deploy to
 *                                                  Cloudflare button reads, in <dir>.
 *   node scripts/build.mjs check <dir>             A template, copied alone into an empty folder,
 *                                                  passes `wrangler deploy --dry-run` there.
 *
 * Each builds the whole app the relay serves at /app first (PEN-200, A1710), into app-dist/app.
 *
 * The version is the source commit and its date, with "+ changes" when the relay or a package
 * it bundles has uncommitted edits. The relay's pages show it (src/version.ts).
 *
 * A browser's usage events carry the Mac build's version that goes with it (A1715): the newest
 * `build-N` tag at or before this commit, versioned as CI versions a Mac build of it.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'jsonc-parser';
import { appVersion } from '../../../.github/scripts/release-versions.mjs';
import { appId, wantedId } from './fetch-app.mjs';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const root = resolve(here, '../..');
const web = join(root, 'apps/web');
const wrangler = join(here, 'node_modules/.bin/wrangler');
/** What the relay bundles from the monorepo: a change here changes the template. */
const SOURCES = ['apps/relay', 'apps/web', 'packages', 'plugins'];
/** The app the relay serves at /app (PEN-200, A1710), built into its static assets. */
const APP_DIST = join(here, 'app-dist');
/** The app stylesheets shared by the relay's pages, concatenated into app-dist/relay/app.css. */
const RELAY_CSS_SOURCES = [
  'packages/ui/src/app/shell/base.css',
  'apps/web/src/shell/page.css',
  'packages/ui/src/app/shell/editor-tokens.css',
  'packages/ui/src/app/shell/sr-only.css',
  'packages/ui/src/app/shell/type.css',
  'apps/web/src/shell/shell.css',
  'apps/web/src/shell/controls.css',
  'packages/ui/src/app/shell/select.css',
  'apps/web/src/settings/kit/settings-rows.css',
  'apps/web/src/theme/look-settings.css',
  'apps/web/src/settings/settings.css',
  'apps/web/src/settings/settings-sections.css',
  // Add Notebook's screens are the app's (A1701).
  'apps/web/src/sources/sources.css',
  'apps/web/src/first-run/first-run.css',
  'apps/web/src/first-run/first-run-steps.css',
];

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

function version() {
  const [commit, date] = git('log', '-1', '--format=%h %cs').split(' ');
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const edited = git('status', '--porcelain', '--', ...SOURCES) !== '';
  return `${commit} (${day})${edited ? ' + changes' : ''}`;
}

/**
 * The Mac app's version for the newest build at or before this commit (A1715), by the release
 * scripts' own rule (`X.Y.(Z+1)-alpha.<build>`), or `0.0.0` without the tags (a shallow checkout).
 */
function appRelease() {
  try {
    const tag = git('describe', '--tags', '--match', 'build-*', '--abbrev=0', 'HEAD');
    const tags = git('tag', '--list', 'v*').split('\n').filter(Boolean);
    return appVersion(tags, Number(tag.slice('build-'.length)));
  } catch {
    return '0.0.0';
  }
}

function run(cmd, args, cwd, env = {}) {
  const done = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  if (done.status !== 0) process.exit(done.status ?? 1);
}

/** Read every pure `index.ts` barrel under `apps/web/src` → Map<barrelFile, Map<export, subpath>>. */
function loadBarrels(dir, out = new Map()) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) loadBarrels(p, out);
    else if (ent.name === 'index.ts') {
      const map = new Map();
      const src = readFileSync(p, 'utf8');
      for (const m of src.matchAll(/export\s+(?:type\s+)?\{([^}]+)\}\s+from\s+'([^']+)';/g)) {
        for (const raw of m[1].split(',')) {
          const clean = raw.trim().replace(/^type\s+/, '');
          if (!clean) continue;
          const [, , alias] = /^(\w+)(?:\s+as\s+(\w+))?$/.exec(clean) ?? [];
          const name = alias ?? clean.split(/\s+/)[0];
          if (name) map.set(name, m[2]);
        }
      }
      if (map.size > 0) out.set(p, map);
    }
  }
  return out;
}

/**
 * Expand barrel imports (`../sources`, `../shell`, …) to their direct submodules while bundling
 * the standalone Add Notebook IIFE, so unused feature components aren't pulled in.
 */
function expandWebBarrels() {
  const barrelMap = loadBarrels(join(web, 'src'));
  return {
    name: 'expand-web-barrels',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('/apps/web/src/') || !/\.(ts|tsx)$/.test(id)) return null;
      const dir = dirname(id);
      let changed = false;
      const out = code.replace(
        /^import(\s+type)?\s*\{([^}]+)\}\s*from\s*(['"])(\.[^'"]+)\3;/gm,
        (full, typeKw, body, _q, spec) => {
          const cand = resolve(dir, spec, 'index.ts');
          const map = barrelMap.get(cand);
          if (!map) return full;
          const grouped = new Map();
          for (const raw of body.split(',')) {
            const item = raw.trim();
            if (!item) continue;
            const m = /^(type\s+)?(\w+)(\s+as\s+\w+)?$/.exec(item);
            if (!m) return full;
            const target = map.get(m[2]);
            if (!target) return full;
            if (!grouped.has(target)) grouped.set(target, []);
            grouped.get(target).push(item);
          }
          changed = true;
          const barrelDir = dirname(cand);
          return [...grouped.entries()]
            .map(([sub, items]) => {
              let rel = relative(dir, resolve(barrelDir, sub)).replace(/\\/g, '/');
              if (!rel.startsWith('.')) rel = './' + rel;
              return `import${typeKw ?? ''} { ${items.join(', ')} } from '${rel}';`;
            })
            .join('\n');
        },
      );
      return changed ? { code: out, map: null } : null;
    },
  };
}

/** Bundles the Add Notebook flow into `app-dist/notebooks/add/flow.js` (A1701). */
async function buildAddFlow() {
  const require = createRequire(join(web, 'package.json'));
  const load = (name) => import(pathToFileURL(require.resolve(name)).href);
  const [vite, react] = await Promise.all([load('vite'), load('@vitejs/plugin-react')]);
  const was = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const result = await vite
    .build({
      configFile: false,
      root: web,
      logLevel: 'error',
      mode: 'production',
      plugins: [expandWebBarrels(), react.default()],
      define: {
        'process.env.NODE_ENV': '"production"',
        'import.meta.url': 'document.baseURI',
      },
      build: {
        write: false,
        minify: true,
        sourcemap: false,
        target: 'es2022',
        cssCodeSplit: false,
        lib: {
          entry: join(web, 'src/relay/main.tsx'),
          formats: ['iife'],
          name: 'PenmossRelayAdd',
          fileName: () => 'flow.js',
        },
      },
    })
    .finally(() => {
      if (was === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = was;
    });
  const chunk = (Array.isArray(result) ? result : [result])
    .flatMap((out) => out.output)
    .find((each) => each.type === 'chunk');
  if (!chunk) throw new Error('Could not build the relay Add Notebook script.');
  const dir = join(APP_DIST, 'notebooks', 'add');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.js'), chunk.code);
}

/** Concatenates the app's shared stylesheets into `app-dist/relay/app.css`. */
function buildRelayCss() {
  const css = RELAY_CSS_SOURCES.map(
    (file) => `/* ${file} */\n${readFileSync(join(root, file), 'utf8')}`,
  ).join('\n');
  const dir = join(APP_DIST, 'relay');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'app.css'), css);
}

/**
 * Builds the whole Penmoss app for a relay into `app-dist/app` (A1710), plus the Add Notebook
 * flow (`app-dist/notebooks/add/flow.js`) and relay stylesheets (`app-dist/relay/app.css`).
 * Returns the id of its files, which the Worker is built with.
 */
async function buildApp() {
  run(
    'pnpm',
    [
      'exec',
      'vite',
      'build',
      '--base',
      '/app/',
      '--outDir',
      join(APP_DIST, 'app'),
      '--emptyOutDir',
      '--logLevel',
      'warn',
    ],
    web,
    { VITE_PENMOSS_HOST: 'relay' },
  );
  await buildAddFlow();
  buildRelayCss();
  return appId(APP_DIST);
}

const define = (app) => [
  '--define',
  `RELAY_VERSION:${JSON.stringify(version())}`,
  '--define',
  `PENMOSS_APP:${JSON.stringify(`penmoss-app:${app}`)}`,
  '--define',
  `PENMOSS_RELEASE:${JSON.stringify(appRelease())}`,
];

/** The button reads these: what each setting is for, on the deploy form. */
const BINDINGS = {
  OWNER_GITHUB_LOGIN: {
    description:
      'Replace `your-github-login` with your GitHub login, such as `octocat`. Only this account can set the relay up, sign in to it and connect Claude.',
  },
  AGENT_LABEL: {
    description: 'The writer’s name for Claude’s edits in History. Leave it as `claude.ai`.',
  },
  ALLOWED_REDIRECT_HOSTS: {
    description:
      'Where a sign-in may be sent, comma-separated. Leave it as `claude.ai,claude.com` for Claude.',
  },
  ALLOWED_EXTENSION_IDS: {
    description:
      'Browser extensions allowed to sign in, comma-separated. Leave the defaults for the Chrome and Firefox Penmoss extensions.',
  },
};

function readme(v) {
  return `# Penmoss Relay

Lets Claude read and write your [Penmoss](https://penmoss.app) notebooks: on claude.ai, in the desktop app and on your phone. It runs on your own Cloudflare account and reaches your notebooks' GitHub repositories through a GitHub App of your own. Penmoss never sees your notes.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/htxryan/penmoss-relay)

1. Press **Deploy to Cloudflare**, and replace \`your-github-login\` in \`OWNER_GITHUB_LOGIN\` with your GitHub login.
2. Open the relay's address, then **Set Up This Relay**: it makes its GitHub App on your account, and you install it on your notebooks' repositories.
3. Sign in, and add your notebooks on the **Notebooks** page.
4. In Claude, add a custom connector with the address the Notebooks page shows.

The whole guide: [Set Up Your Relay](https://penmoss.app/docs/relay/), then [Use Penmoss in Claude](https://penmoss.app/docs/agents/claude-ai/).

## Updating

[Manage Your Relay](https://penmoss.app/docs/relay/manage/#update-your-relay) has the steps. Your copy of this repository is yours: it doesn't follow this one. To update, download [\`index.js\`](https://github.com/htxryan/penmoss-relay/raw/main/index.js) from here and upload it to your copy on GitHub (**Add file**, **Upload files**). Cloudflare deploys it, and its build fetches the Penmoss app that \`index.js\` was built with (\`fetch-app.mjs\`). The relay's pages show which version you run.

A copy made before the relay served the app at \`/app\` needs [\`wrangler.jsonc\`](https://github.com/htxryan/penmoss-relay/raw/main/wrangler.jsonc) and [\`fetch-app.mjs\`](https://github.com/htxryan/penmoss-relay/raw/main/fetch-app.mjs) uploaded with \`index.js\`, once.

The relay also serves the whole Penmoss app, for you alone: open \`/app\` on its address and sign in. See [Penmoss in a Browser](https://penmoss.app/docs/browser/).

This is version ${v}. It is built from [\`apps/relay\`](https://github.com/htxryan/penmoss/tree/main/apps/relay) in htxryan/penmoss, and every change here is made there: edits to this repository are overwritten.
`;
}

async function template(out) {
  const config = parse(readFileSync(join(here, 'wrangler.jsonc'), 'utf8'));
  const v = version();
  const app = await buildApp();
  const bundle = mkdtempSync(join(tmpdir(), 'penmoss-relay-'));
  try {
    run(wrangler, ['deploy', '--dry-run', '--outdir', bundle, ...define(app)], here);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    cpSync(join(bundle, 'index.js'), join(out, 'index.js'));
  } finally {
    rmSync(bundle, { recursive: true, force: true });
  }
  // The built static assets (app/, notebooks/add/flow.js, relay/app.css), and what fetches them
  // again when only index.js is uploaded to a copy (fetch-app.mjs).
  mkdirSync(join(out, 'app-dist'), { recursive: true });
  for (const entry of readdirSync(APP_DIST)) {
    if (entry.startsWith('.')) continue;
    cpSync(join(APP_DIST, entry), join(out, 'app-dist', entry), { recursive: true });
  }
  cpSync(join(here, 'scripts', 'fetch-app.mjs'), join(out, 'fetch-app.mjs'));
  writeFileSync(join(out, 'app-id'), `${app}\n`);
  const generic = { ...config };
  delete generic.$schema;
  delete generic.env;
  const relayConfig = {
    ...generic,
    name: 'penmoss-relay',
    main: 'index.js',
    // Already bundled, with its version in it.
    no_bundle: true,
    // Only index.js: never the wasm and html in node_modules, which Cloudflare's build installs.
    find_additional_modules: false,
    // The app at /app is the one index.js was built with: fetched when app-dist/ holds another.
    build: { command: 'node fetch-app.mjs' },
  };
  writeFileSync(
    join(out, 'wrangler.jsonc'),
    `// Penmoss Relay ${v}. Built from htxryan/penmoss (apps/relay/wrangler.jsonc); edit it there.\n${JSON.stringify(relayConfig, null, 2)}\n`,
  );
  const wranglerVersion = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
    .devDependencies.wrangler;
  writeFileSync(
    join(out, 'package.json'),
    `${JSON.stringify(
      {
        name: 'penmoss-relay',
        private: true,
        license: 'MIT',
        description: 'Penmoss Relay: lets Claude read and write your Penmoss notebooks.',
        scripts: { deploy: 'wrangler deploy', dev: 'wrangler dev' },
        devDependencies: { wrangler: wranglerVersion },
        cloudflare: { bindings: BINDINGS },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(out, '.dev.vars.example'),
    '# Your GitHub login: only this account can set the relay up, sign in to it and connect Claude.\nOWNER_GITHUB_LOGIN=your-github-login\n',
  );
  writeFileSync(join(out, '.gitignore'), 'node_modules/\n.wrangler/\n.dev.vars\n');
  writeFileSync(join(out, 'README.md'), readme(v));
  cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
  console.log(`Penmoss Relay ${v}: template in ${out}`);
}

function check(dir) {
  const alone = mkdtempSync(join(tmpdir(), 'penmoss-relay-check-'));
  try {
    cpSync(resolve(dir), alone, { recursive: true });
    // As Cloudflare's build has it: wrangler installed beside the template, wasm and all.
    const installed = join(alone, 'node_modules', 'blake3-wasm', 'dist');
    mkdirSync(installed, { recursive: true });
    writeFileSync(
      join(installed, 'blake3_js_bg.wasm'),
      new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]),
    );
    run(wrangler, ['deploy', '--dry-run', '--outdir', join(alone, '.dry-run')], alone);
    const want = readFileSync(join(alone, 'app-id'), 'utf8').trim();
    if (appId(join(alone, 'app-dist')) !== want || wantedId(join(alone, 'index.js')) !== want) {
      throw new Error('The template’s app is not the one its index.js names.');
    }
    const uploaded = readdirSync(join(alone, '.dry-run'), { recursive: true })
      .map(String)
      .filter((each) => !each.endsWith('.map') && !each.endsWith('README.md'));
    if (uploaded.join() !== 'index.js') {
      throw new Error(`The template would upload more than index.js: ${uploaded.join(', ')}`);
    }
  } finally {
    rmSync(alone, { recursive: true, force: true });
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'deploy') {
  const app = await buildApp();
  run(wrangler, ['deploy', '--env', 'penmoss', ...define(app), ...rest], here);
} else if (command === 'app') {
  // The app alone, for the browser app's end-to-end suite under `wrangler dev` (PEN-20).
  await buildApp();
} else if (command === 'template' && rest[0]) {
  await template(resolve(rest[0]));
} else if (command === 'check' && rest[0]) {
  check(rest[0]);
} else {
  console.error('Usage: node scripts/build.mjs deploy | app | template <dir> | check <dir>');
  process.exit(2);
}
