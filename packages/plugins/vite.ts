import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * The plugins shipped with the app as files of its own (PEN-296 P11): each plugin's `app/`
 * folder at `plugins/<folder>/` under the page's root, where its frames load them by URL. Copied
 * into the build; served from the repository in dev and preview, readable from any origin, as the
 * Mac's protocol and the relay serve them (a frame's origin is opaque).
 *
 * A plugin with a `build` script (Excalidraw) is built here first whenever its sources changed
 * since its `app/` was (`app/.source-hash`), so every build of the app (the Mac's, the relay's,
 * Android's, the tests') ships it current.
 */
const ROOT = fileURLToPath(new URL('../../plugins/', import.meta.url));

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.md': 'text/markdown; charset=utf-8',
};

const STAMP = '.source-hash';

/** Every file a plugin's build reads: all but its output and dependencies. */
function sourceHash(dir: string): string {
  const hash = createHash('sha256');
  const walk = (at: string) => {
    for (const name of readdirSync(at).sort()) {
      if (at === dir && (name === 'app' || name === 'node_modules')) continue;
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else hash.update(relative(dir, path)).update('\0').update(readFileSync(path));
    }
  };
  walk(dir);
  return hash.digest('hex');
}

/** Whether the plugin has a build (a `build` script). */
function hasBuild(dir: string): boolean {
  const pkg = join(dir, 'package.json');
  if (!existsSync(pkg)) return false;
  const scripts = (
    JSON.parse(readFileSync(pkg, 'utf8')) as {
      scripts?: Record<string, string>;
    }
  ).scripts;
  return Boolean(scripts?.['build']);
}

/** Builds a plugin that has a build, unless its `app/` is from these sources. */
function ensureBuilt(dir: string): void {
  if (!hasBuild(dir)) return;
  const hash = sourceHash(dir);
  const stamp = join(dir, 'app', STAMP);
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === hash) return;
  execFileSync('pnpm', ['run', 'build'], { cwd: dir, stdio: 'inherit' });
  writeFileSync(stamp, hash);
}

/** Every shipped plugin's frame files: `<folder>/<path inside app/>` → its file on disk. */
function shippedPluginFiles(root = ROOT): Map<string, string> {
  const out = new Map<string, string>();
  for (const folder of readdirSync(root).sort()) {
    const dir = join(root, folder);
    if (!existsSync(join(dir, 'penmoss-plugin.json'))) continue;
    ensureBuilt(dir);
    const app = join(dir, 'app');
    // A plugin of declarations alone (Icons, PEN-371) has no frame files to ship.
    if (!existsSync(app) && !hasBuild(dir)) continue;
    if (!existsSync(app)) {
      throw new Error(
        `The ${folder} plugin hasn't been built: run \`pnpm --filter "./plugins/${folder}" build\`.`,
      );
    }
    const walk = (at: string) => {
      for (const name of readdirSync(at).sort()) {
        if (name === STAMP) continue;
        const path = join(at, name);
        if (statSync(path).isDirectory()) walk(path);
        else out.set(`${folder}/${relative(app, path).split(sep).join('/')}`, path);
      }
    };
    walk(app);
  }
  return out;
}

export function shippedPlugins(prefix = 'plugins/'): Plugin {
  const serve = (server: {
    middlewares: { use: (fn: never) => void };
    config: { base: string };
  }) => {
    const files = shippedPluginFiles();
    const at = `${server.config.base}${prefix}`;
    server.middlewares.use(((
      request: { url?: string },
      response: { setHeader: (n: string, v: string) => void; end: (b: Buffer) => void },
      next: () => void,
    ) => {
      const path = (request.url ?? '').split('?')[0] ?? '';
      const file = path.startsWith(at)
        ? files.get(decodeURIComponent(path.slice(at.length)))
        : undefined;
      if (!file) return next();
      response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.end(readFileSync(file));
    }) as never);
  };
  return {
    name: 'penmoss-shipped-plugins',
    configureServer: (server) => serve(server),
    configurePreviewServer: (server) => serve(server),
    generateBundle() {
      for (const [path, file] of shippedPluginFiles()) {
        this.emitFile({ type: 'asset', fileName: `${prefix}${path}`, source: readFileSync(file) });
      }
    },
  };
}
