/**
 * The relay's Add Notebook script (PEN-194, A1701): the app's own Add Notebook screens
 * (apps/web/src/relay/main.tsx, and the FirstRun*.tsx it mounts), bundled with React into one
 * file the relay serves at /notebooks/add/flow.js. A Worker can't run a bundler, so this writes
 * it into `src/add-flow.gen.ts`; `test/add-flow.test.ts` fails when it is stale.
 *
 *   node scripts/add-flow.mjs
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '../../web');
const ENTRY = join(web, 'src/relay/main.tsx');
export const OUT = join(here, '../src/add-flow.gen.ts');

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
 * this standalone IIFE, so unused feature components re-exported beside services aren't pulled in.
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

/** Vite and React's plugin as apps/web has them, so the screens build as the app's do. */
async function tools() {
  const require = createRequire(join(web, 'package.json'));
  const load = (name) => import(pathToFileURL(require.resolve(name)).href);
  const [vite, react] = await Promise.all([load('vite'), load('@vitejs/plugin-react')]);
  return { build: vite.build, react: react.default };
}

export async function generate() {
  const { build, react } = await tools();
  // React's packages and Vite pick their builds by NODE_ENV: production, whoever runs this (the
  // test runner sets `test`).
  const was = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const result = await build({
    configFile: false,
    root: web,
    // The brand mark's `new URL(…, import.meta.url)` is inlined as data: a warning, not a fault.
    logLevel: 'error',
    mode: 'production',
    plugins: [expandWebBarrels(), react()],
    define: {
      'process.env.NODE_ENV': '"production"',
      // One classic script has no import.meta: assets (the brand mark) resolve against the page.
      'import.meta.url': 'document.baseURI',
    },
    build: {
      write: false,
      minify: true,
      sourcemap: false,
      target: 'es2022',
      cssCodeSplit: false,
      lib: { entry: ENTRY, formats: ['iife'], name: 'PenmossRelayAdd', fileName: () => 'flow.js' },
    },
  }).finally(() => {
    if (was === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = was;
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((each) => each.output);
  const chunk = outputs.find((each) => each.type === 'chunk');
  if (!chunk) throw new Error('vite built no script');
  return `// Written by scripts/add-flow.mjs from apps/web/src/relay: don't edit it by hand.\nexport const ADD_FLOW_JS = ${JSON.stringify(chunk.code)};\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(OUT, await generate());
}
