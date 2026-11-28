#!/usr/bin/env node
/**
 * The app for a relay copied from the template (PEN-200, A1710). Wrangler runs this before every
 * deploy of a copy (`build.command` in the template's wrangler.jsonc), in Cloudflare's build.
 *
 * The relay serves the whole Penmoss app at `/app`, from the files in `app-dist/`. The template
 * holds them, so a fresh copy has them; but a copy is updated by uploading a newer `index.js`
 * alone, so its `app-dist/` may be the old app. `index.js` names the app it was built with
 * (`penmoss-app:<id>`, the id of its files: see `appId`), and when `app-dist/` holds another, this
 * downloads that app from htxryan/penmoss-relay's tag `app-<id>` and checks it before using it.
 *
 * Only Node's own modules: the copy installs nothing else.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const TEMPLATE = 'htxryan/penmoss-relay';
const DIR = 'app-dist';

/**
 * Every file under `dir` but dotfiles, as paths with `/`.
 * @param {string} dir
 * @returns {string[]}
 */
function filesOf(dir) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} at */
  const walk = (at) => {
    for (const name of readdirSync(at)) {
      // `.gitignore` and `.assetsignore` aren't the app's.
      if (name.startsWith('.')) continue;
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else out.push(relative(dir, path).split(sep).join('/'));
    }
  };
  try {
    walk(dir);
  } catch {
    return [];
  }
  return out.sort();
}

/**
 * The id of an app's files: SHA-256 of each file's SHA-256 and path, in path order.
 * @param {string} dir
 * @returns {string}
 */
export function appId(dir) {
  const all = createHash('sha256');
  for (const path of filesOf(dir)) {
    const each = createHash('sha256')
      .update(readFileSync(join(dir, path)))
      .digest('hex');
    all.update(`${each}  ${path}\n`);
  }
  return all.digest('hex');
}

/**
 * The app `index.js` was built with.
 * @param {string} indexJs
 * @returns {string | null}
 */
export function wantedId(indexJs) {
  const found = /penmoss-app:([0-9a-f]{64})/.exec(readFileSync(indexJs, 'utf8'));
  return found ? found[1] : null;
}

/**
 * The regular files of a tar archive, by path.
 * @param {Uint8Array} bytes
 * @returns {Map<string, Buffer>}
 */
function untar(bytes) {
  const out = new Map();
  let longName = null;
  for (let at = 0; at + 512 <= bytes.length;) {
    const header = bytes.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const text = (from, length) => {
      const field = header.subarray(from, from + length);
      const end = field.indexOf(0);
      return Buffer.from(end === -1 ? field : field.subarray(0, end)).toString('utf8');
    };
    const size = parseInt(text(124, 12).trim() || '0', 8);
    const type = String.fromCharCode(header[156]);
    const body = bytes.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const path = /\d+ path=([^\n]*)\n/.exec(Buffer.from(body).toString('utf8'));
      longName = path ? path[1] : null;
      continue;
    }
    if (type === 'L') {
      longName = Buffer.from(body).toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (type === 'g') continue;
    const prefix = text(257, 6) === 'ustar' ? text(345, 155) : '';
    const name = longName ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100));
    longName = null;
    if (type === '0' || type === '\0') out.set(name, Buffer.from(body));
  }
  return out;
}

/**
 * Writes the app in a repository's archive (`git archive --prefix=<top>/`, as GitHub serves a
 * tag's tarball) into `dir`, in place of what was there.
 * @param {Uint8Array} tarGz
 * @param {string} dir
 */
export function unpack(tarGz, dir) {
  const files = untar(gunzipSync(tarGz));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [path, bytes] of files) {
    // `penmoss-relay-<sha>/app-dist/…`: the repository's top folder, then the app's.
    const parts = path.split('/');
    if (parts[1] !== DIR || parts.length < 3 || parts.some((part) => part === '..' || !part)) {
      continue;
    }
    const to = join(dir, ...parts.slice(2));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, bytes);
  }
}

async function main() {
  const here = process.cwd();
  const want = wantedId(join(here, 'index.js'));
  if (!want) {
    console.error('index.js names no app: upload the index.js from htxryan/penmoss-relay.');
    process.exit(1);
  }
  const dir = join(here, DIR);
  if (appId(dir) === want) {
    console.log(`The app ${want.slice(0, 12)} is here.`);
    return;
  }
  const url = `https://codeload.github.com/${TEMPLATE}/tar.gz/refs/tags/app-${want}`;
  console.log(`Fetching the app ${want.slice(0, 12)} from ${TEMPLATE}…`);
  const response = await fetch(url);
  if (!response.ok) {
    console.error(`GitHub answered ${response.status} for ${url}.`);
    process.exit(1);
  }
  unpack(Buffer.from(await response.arrayBuffer()), dir);
  const got = appId(dir);
  if (got !== want) {
    rmSync(dir, { recursive: true, force: true });
    console.error(`The app downloaded is ${got}, not ${want}: nothing was deployed.`);
    process.exit(1);
  }
  console.log(`The app ${want.slice(0, 12)} is in ${DIR}/.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
