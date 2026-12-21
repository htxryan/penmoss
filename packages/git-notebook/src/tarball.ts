import { bestEffort } from '@penmoss/core/best-effort';
/**
 * Reading a tar stream without holding it (PEN-196): the GitHub transport's first sync reads a
 * notebook from one tarball of its commit, not one API call per file. Only the files `keep` asks
 * for are held; the rest stream past. Platform-free: web streams only, as in a Worker.
 *
 * Covers what `git archive` writes (GitHub's tarballs): ustar headers with a prefix, pax `x`
 * headers for long paths, a pax `g` header (the commit id), and GNU `L` long names for good measure.
 */

export interface TarEntry {
  /** The file's path, after `strip` leading folders. */
  readonly path: string;
  readonly size: number;
}

const BLOCK = 512;
const decoder = /* @__PURE__ */ new TextDecoder();

/** Bytes from a stream, taken or skipped in exact amounts. */
class Bytes {
  private readonly chunks: Uint8Array[] = [];
  private have = 0;
  private done = false;

  constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array>) {}

  private async fill(n: number): Promise<boolean> {
    while (this.have < n && !this.done) {
      const next = await this.reader.read();
      if (next.done) this.done = true;
      else if (next.value.byteLength > 0) {
        this.chunks.push(next.value);
        this.have += next.value.byteLength;
      }
    }
    return this.have >= n;
  }

  private drop(n: number, into?: Uint8Array): void {
    let at = 0;
    while (at < n) {
      const chunk = this.chunks[0]!;
      const k = Math.min(chunk.byteLength, n - at);
      into?.set(chunk.subarray(0, k), at);
      at += k;
      if (k === chunk.byteLength) this.chunks.shift();
      else this.chunks[0] = chunk.subarray(k);
    }
    this.have -= n;
  }

  /** The next `n` bytes, or null when the stream ends first. */
  async take(n: number): Promise<Uint8Array | null> {
    if (!(await this.fill(n))) return null;
    const out = new Uint8Array(n);
    this.drop(n, out);
    return out;
  }

  /** Passes `n` bytes without keeping them; false when the stream ends first. */
  async skip(n: number): Promise<boolean> {
    while (n > 0) {
      if (!(await this.fill(1))) return false;
      const k = Math.min(this.have, n);
      this.drop(k);
      n -= k;
    }
    return true;
  }
}

const text = (block: Uint8Array, from: number, length: number): string => {
  const field = block.subarray(from, from + length);
  const end = field.indexOf(0);
  return decoder.decode(end === -1 ? field : field.subarray(0, end));
};

function sizeOf(block: Uint8Array): number {
  // Base-256 for sizes past 8 GB; octal otherwise.
  if (block[124]! & 0x80) {
    let size = block[124]! & 0x7f;
    for (let i = 125; i < 136; i++) size = size * 256 + block[i]!;
    return size;
  }
  const octal = text(block, 124, 12).trim();
  return octal ? parseInt(octal, 8) : 0;
}

/** The `path` record of a pax header, if it has one. */
function paxPath(data: Uint8Array): string | null {
  // Each record is `<length> <key>=<value>\n`, its length in bytes (a path may be UTF-8).
  let at = 0;
  let path: string | null = null;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    if (space === -1) break;
    const length = parseInt(decoder.decode(data.subarray(at, space)), 10);
    if (!(length > 0) || at + length > data.length) break;
    const record = data.subarray(space + 1, at + length - 1);
    const equals = record.indexOf(0x3d);
    if (equals !== -1 && decoder.decode(record.subarray(0, equals)) === 'path') {
      path = decoder.decode(record.subarray(equals + 1));
    }
    at += length;
  }
  return path;
}

/** The most a long name's extended header may hold (a path is a few KB at most). */
const MAX_LONG_NAME = 64 * 1024;

/**
 * The regular files of the tar `stream` that `keep` accepts, by path. `strip` drops that many
 * leading folders from each path (a GitHub tarball's one top folder, `owner-repo-sha/`).
 */
export async function readTar(
  stream: ReadableStream<Uint8Array>,
  keep: (entry: TarEntry) => boolean,
  options: {
    readonly strip?: number;
    /** Stops reading (and inflating) as soon as it says so: a plugin over its limit. */
    readonly stop?: () => boolean;
  } = {},
): Promise<Map<string, Uint8Array>> {
  const reader = stream.getReader();
  const bytes = new Bytes(reader);
  const out = new Map<string, Uint8Array>();
  const strip = options.strip ?? 0;
  let longPath: string | null = null;
  try {
    for (;;) {
      if (options.stop?.()) break;
      const header = await bytes.take(BLOCK);
      if (!header || header.every((byte) => byte === 0)) break;
      const size = sizeOf(header);
      const padded = Math.ceil(size / BLOCK) * BLOCK;
      const type = String.fromCharCode(header[156]!);
      if (type === 'x' || type === 'L') {
        // A long name is a path, never more than a few KB: a bigger one is skipped unread.
        if (size > MAX_LONG_NAME) {
          if (!(await bytes.skip(padded))) break;
          continue;
        }
        const data = await bytes.take(padded);
        if (!data) break;
        longPath = type === 'x' ? paxPath(data.subarray(0, size)) : text(data, 0, size);
        continue;
      }
      const ustar = text(header, 257, 6) === 'ustar';
      const prefix = ustar ? text(header, 345, 155) : '';
      const name = text(header, 0, 100);
      const full = longPath ?? (prefix ? `${prefix}/${name}` : name);
      longPath = null;
      const path = full.split('/').slice(strip).join('/');
      const regular = type === '0' || type === '\0';
      if (regular && path && keep({ path, size })) {
        const data = await bytes.take(padded);
        if (!data) break;
        out.set(path, data.slice(0, size));
      } else if (!(await bytes.skip(padded))) {
        break;
      }
    }
  } finally {
    await bestEffort(reader.cancel());
  }
  return out;
}
