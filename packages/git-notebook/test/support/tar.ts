/**
 * Writes tar archives as `git archive` does (GitHub's tarballs, PEN-196): a pax `g` header naming
 * the commit, ustar headers, a pax `x` header for a path too long for one, and folders. Tests read
 * them back with `readTar` and serve them gzipped from the fake GitHub.
 */
const encoder = new TextEncoder();
const BLOCK = 512;

function header(name: string, size: number, type: string, prefix = '', link = ''): Uint8Array {
  const block = new Uint8Array(BLOCK);
  const put = (text: string, at: number, length: number) =>
    block.set(encoder.encode(text).subarray(0, length), at);
  put(name, 0, 100);
  put('0000644\0', 100, 8);
  put('0000000\0', 108, 8);
  put('0000000\0', 116, 8);
  put(`${size.toString(8).padStart(11, '0')}\0`, 124, 12);
  put('00000000000\0', 136, 12);
  put('        ', 148, 8);
  put(type, 156, 1);
  put(link, 157, 100);
  put('ustar\0', 257, 6);
  put('00', 263, 2);
  put(prefix, 345, 155);
  const sum = block.reduce((total, byte) => total + byte, 0);
  put(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8);
  return block;
}

const pad = (bytes: Uint8Array) => {
  const out = new Uint8Array(Math.ceil(bytes.length / BLOCK) * BLOCK);
  out.set(bytes);
  return out;
};

function paxRecord(key: string, value: string): Uint8Array {
  const body = ` ${key}=${value}\n`;
  // The length counts its own digits.
  const bodyLength = encoder.encode(body).length;
  let length = bodyLength + String(bodyLength).length;
  if (String(length).length + bodyLength !== length) length = String(length).length + bodyLength;
  return encoder.encode(`${length}${body}`);
}

export interface TarFile {
  readonly path: string;
  /** Bytes, or null for a folder. */
  readonly bytes: Uint8Array | null;
  /** Write a long path as ustar's prefix and name (true) rather than a pax header. */
  readonly prefix?: boolean;
  /** A symbolic link to this path (its `bytes` null). */
  readonly link?: string;
}

export function tar(files: readonly TarFile[], commit = '0'.repeat(40)): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const comment = paxRecord('comment', commit);
  parts.push(header('pax_global_header', comment.length, 'g'), pad(comment));
  for (const file of files) {
    const type = file.link !== undefined ? '2' : file.bytes ? '0' : '5';
    const size = file.bytes?.length ?? 0;
    const pathBytes = encoder.encode(file.path).length;
    if (pathBytes <= 100) {
      parts.push(header(file.path, size, type, '', file.link));
    } else if (file.prefix) {
      const cut = file.path.lastIndexOf('/');
      parts.push(header(file.path.slice(cut + 1), size, type, file.path.slice(0, cut)));
    } else {
      const record = paxRecord('path', file.path);
      parts.push(header('PaxHeader', record.length, 'x'), pad(record));
      parts.push(header(file.path.slice(0, 100), size, type));
    }
    if (file.bytes) parts.push(pad(file.bytes));
  }
  parts.push(new Uint8Array(BLOCK * 2));
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A stream of `bytes` in chunks of `size`, as a network would deliver it. */
export function chunked(
  bytes: Uint8Array<ArrayBuffer>,
  size = 300,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) controller.close();
      else {
        controller.enqueue(bytes.slice(at, at + size));
        at += size;
      }
    },
  });
}

export async function gzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
