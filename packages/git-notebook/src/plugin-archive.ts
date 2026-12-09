/**
 * A plug-in from GitHub, unpacked into the files of its `.penmoss/plugins/<id>/` folder (PEN-296
 * T9): a release's `penmoss-plugin.zip`, or the default branch's tarball. The plug-in is the
 * folder holding `penmoss-plugin.json`: the archive's top, or its one top folder. Hidden files
 * (`.github/`, `.gitignore`) are left out; the whole is at most 20 MB, counted before anything is
 * inflated. Its folder is named by its manifest's id, and `penmoss-origin.json` says where it came
 * from. Platform-free: web streams only, as in a Worker, Electron's main process and a WebView.
 */
import { validItemPath } from '@penmoss/model/item';
import { MANIFEST_FILE, parseManifest, type Manifest } from '@penmoss/plugins/manifest';
import { ORIGIN_FILE, originText, type PluginOrigin } from '@penmoss/plugins/origin';
import { MAX_PLUGIN_BYTES, validPluginFolder } from './plugins';
import { readTar } from './tarball';

export type PluginArchiveKind = 'zip' | 'tar.gz';

export interface UnpackedPlugin {
  readonly manifest: Manifest;
  /** Every file of its folder, `penmoss-origin.json` among them. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  /** Their size in all. */
  readonly bytes: number;
  readonly origin: PluginOrigin;
}

type UnpackReason = 'no_plugin' | 'too_big' | 'bad_plugin';

export type UnpackResult =
  | { readonly ok: true; readonly value: UnpackedPlugin }
  | { readonly ok: false; readonly error: { reason: UnpackReason; message: string } };

const TOO_BIG = 'It’s bigger than 20 MB, the most a plug-in may be.';
const encoder = new TextEncoder();

class ArchiveError extends Error {
  constructor(
    readonly reason: UnpackReason,
    message: string,
  ) {
    super(message);
  }
}

/** One chunk as a stream, for a decompressor. */
const streamOf = (bytes: Uint8Array) =>
  new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.close();
    },
  });

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;

async function inflate(data: Uint8Array, size: number): Promise<Uint8Array> {
  const stream = streamOf(data).pipeThrough(
    new DecompressionStream('deflate-raw'),
  ) as ReadableStream<Uint8Array>;
  const out = new Uint8Array(size);
  let at = 0;
  const reader = stream.getReader();
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    if (at + next.value.byteLength > size) {
      await reader.cancel();
      throw new ArchiveError('bad_plugin', 'Its zip file says a file is smaller than it is.');
    }
    out.set(next.value, at);
    at += next.value.byteLength;
  }
  if (at !== size) throw new ArchiveError('bad_plugin', 'Its zip file is damaged.');
  return out;
}

/** The files of a zip (no folders), each checked against `limit` in all before it is inflated. */
async function readZip(zip: Uint8Array, limit: number): Promise<Map<string, Uint8Array>> {
  // The end of the central directory: the last signature in the last 64 KB (a comment may follow).
  let end = -1;
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 0xffff); at--) {
    if (u32(zip, at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new ArchiveError('bad_plugin', 'Its penmoss-plugin.zip isn’t a zip file.');
  const count = u16(zip, end + 10);
  let at = u32(zip, end + 16);
  const decoder = new TextDecoder();
  const entries: { name: string; method: number; packed: number; size: number; local: number }[] =
    [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || u32(zip, at) !== 0x02014b50) {
      throw new ArchiveError('bad_plugin', 'Its zip file is damaged.');
    }
    const flags = u16(zip, at + 8);
    const method = u16(zip, at + 10);
    const packed = u32(zip, at + 20);
    const size = u32(zip, at + 24);
    const nameLength = u16(zip, at + 28);
    const extra = u16(zip, at + 30);
    const comment = u16(zip, at + 32);
    const local = u32(zip, at + 42);
    const name = decoder.decode(zip.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    if (name.endsWith('/')) continue;
    if (flags & 1) throw new ArchiveError('bad_plugin', 'Its zip file is encrypted.');
    if (packed === 0xffffffff || size === 0xffffffff) throw new ArchiveError('too_big', TOO_BIG);
    if (method !== 0 && method !== 8) {
      throw new ArchiveError('bad_plugin', 'Its zip file is packed in a way Penmoss can’t read.');
    }
    total += size;
    if (total > limit) throw new ArchiveError('too_big', TOO_BIG);
    entries.push({ name, method, packed, size, local });
  }
  const files = new Map<string, Uint8Array>();
  for (const entry of entries) {
    const { local } = entry;
    if (local + 30 > zip.length || u32(zip, local) !== 0x04034b50) {
      throw new ArchiveError('bad_plugin', 'Its zip file is damaged.');
    }
    const start = local + 30 + u16(zip, local + 26) + u16(zip, local + 28);
    const data = zip.subarray(start, start + entry.packed);
    if (data.length !== entry.packed)
      throw new ArchiveError('bad_plugin', 'Its zip file is cut short.');
    files.set(entry.name, entry.method === 0 ? data.slice() : await inflate(data, entry.size));
  }
  return files;
}

/** A tarball's files under its one top folder (GitHub's `owner-repo-sha/`), at most `limit` in all. */
async function readTarball(bytes: Uint8Array, limit: number): Promise<Map<string, Uint8Array>> {
  let total = 0;
  let over = false;
  const stream = streamOf(bytes).pipeThrough(
    new DecompressionStream('gzip'),
  ) as ReadableStream<Uint8Array>;
  const files = await readTar(
    stream,
    ({ path, size }) => {
      if (!wanted(path)) return false;
      total += size;
      if (total > limit) over = true;
      return !over;
    },
    { strip: 1, stop: () => over },
  );
  if (over) throw new ArchiveError('too_big', TOO_BIG);
  return files;
}

/** A path worth copying: no hidden file or folder, and no `__MACOSX/` a Mac's zip adds. */
function wanted(path: string): boolean {
  return !path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX');
}

/** The plug-in's folder in the archive: its top, or its one top folder holding the manifest. */
function pluginRoot(paths: readonly string[]): string | null {
  if (paths.includes(MANIFEST_FILE)) return '';
  const tops = new Set(paths.map((path) => path.split('/')[0]!));
  if (tops.size !== 1) return null;
  const [top] = [...tops];
  return paths.includes(`${top}/${MANIFEST_FILE}`) ? `${top}/` : null;
}

/** The plug-in in `archive`, as the files of its folder, from `origin`. */
export async function unpackPlugin(
  archive: { readonly kind: PluginArchiveKind; readonly bytes: Uint8Array },
  origin: PluginOrigin,
): Promise<UnpackResult> {
  try {
    const all =
      archive.kind === 'zip'
        ? await readZip(archive.bytes, MAX_PLUGIN_BYTES)
        : await readTarball(archive.bytes, MAX_PLUGIN_BYTES);
    const paths = [...all.keys()].filter(wanted);
    const root = pluginRoot(paths);
    if (root === null) {
      throw new ArchiveError(
        'no_plugin',
        archive.kind === 'zip'
          ? 'Its penmoss-plugin.zip has no penmoss-plugin.json at its top.'
          : 'It has no penmoss-plugin.json at its top, and no release with a penmoss-plugin.zip.',
      );
    }
    const files = new Map<string, Uint8Array>();
    let bytes = 0;
    for (const path of paths) {
      if (!path.startsWith(root)) continue;
      const rel = path.slice(root.length);
      if (rel === ORIGIN_FILE) continue;
      const said = `“${rel}” can’t be a plug-in’s file name.`;
      if (!validItemPath(rel)) throw new ArchiveError('bad_plugin', said);
      const data = all.get(path)!;
      files.set(rel, data);
      bytes += data.byteLength;
    }
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(files.get(MANIFEST_FILE)));
    } catch {
      throw new ArchiveError('bad_plugin', 'Its penmoss-plugin.json isn’t JSON.');
    }
    const parsed = parseManifest(json);
    if (!parsed.ok) {
      const problems = parsed.problems.map((p) => `${p.field} ${p.message}`).join('; ');
      throw new ArchiveError('bad_plugin', `Its penmoss-plugin.json: ${problems}.`);
    }
    const manifest = parsed.manifest;
    if (!validPluginFolder(manifest.id)) {
      throw new ArchiveError('bad_plugin', `Its id, “${manifest.id}”, can’t name a folder.`);
    }
    if (manifest.id.startsWith('app.penmoss.')) {
      throw new ArchiveError('bad_plugin', 'Its id is one of Penmoss’s own.');
    }
    const record = encoder.encode(originText(origin));
    files.set(ORIGIN_FILE, record);
    bytes += record.byteLength;
    if (bytes > MAX_PLUGIN_BYTES) throw new ArchiveError('too_big', TOO_BIG);
    return { ok: true, value: { manifest, files, bytes, origin } };
  } catch (error) {
    if (error instanceof ArchiveError) {
      return { ok: false, error: { reason: error.reason, message: error.message } };
    }
    return {
      ok: false,
      error: {
        reason: 'bad_plugin',
        message: `It couldn’t be read: ${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }
}
