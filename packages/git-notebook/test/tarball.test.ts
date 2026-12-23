/**
 * `readTar` (PEN-196): the files of a tar stream as `git archive` writes it, a long path by pax
 * header or by ustar prefix, folders and unwanted files streamed past, the top folder stripped.
 */
import { describe, expect, it } from 'vitest';
import { eachTarFile, readTar } from '../src/tarball';
import { chunked, gzip, tar } from './support/tar';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const bytes = (text: string) => encoder.encode(text);

describe('readTar', () => {
  it('reads the files it keeps, by path, and streams past the rest', async () => {
    const deep = `notes/${'Ä long folder name '.repeat(6)}/Crème brûlée.md`;
    const prefixed = `notes/${'p'.repeat(90)}/${'q'.repeat(40)}.md`;
    const big = new Uint8Array(5000).fill(7);
    const archive = tar([
      { path: 'repo-abc1234/', bytes: null },
      { path: 'repo-abc1234/notes/', bytes: null },
      { path: 'repo-abc1234/notes/a.md', bytes: bytes('# A\n') },
      { path: `repo-abc1234/${deep}`, bytes: bytes('long path') },
      { path: `repo-abc1234/${prefixed}`, bytes: bytes('prefixed'), prefix: true },
      { path: 'repo-abc1234/big.bin', bytes: big },
      { path: 'repo-abc1234/empty.md', bytes: new Uint8Array(0) },
      { path: 'repo-abc1234/notes/z.md', bytes: bytes('last') },
    ]);
    const seen: string[] = [];
    const files = await readTar(
      chunked(archive, 97),
      ({ path }) => {
        seen.push(path);
        return path !== 'big.bin';
      },
      { strip: 1 },
    );
    expect(seen).toEqual(['notes/a.md', deep, prefixed, 'big.bin', 'empty.md', 'notes/z.md']);
    expect([...files.keys()]).toEqual(['notes/a.md', deep, prefixed, 'empty.md', 'notes/z.md']);
    expect(decoder.decode(files.get(deep))).toBe('long path');
    expect(decoder.decode(files.get(prefixed))).toBe('prefixed');
    expect(files.get('empty.md')).toEqual(new Uint8Array(0));
    expect(decoder.decode(files.get('notes/z.md'))).toBe('last');
  });

  it('reads a gzipped tarball as the transport gets it', async () => {
    const archive = await gzip(tar([{ path: 'top/x.md', bytes: bytes('x') }]));
    const stream = chunked(archive).pipeThrough(
      new DecompressionStream('gzip'),
    ) as ReadableStream<Uint8Array>;
    const files = await readTar(stream, () => true, { strip: 1 });
    expect(decoder.decode(files.get('x.md'))).toBe('x');
  });

  it('says whether it read the archive to its end', async () => {
    const archive = tar([{ path: 'top/a.md', bytes: bytes('a') }]);
    const none = () => undefined;
    expect(await eachTarFile(chunked(archive), () => true, none)).toBe(true);
    // Cut between two files: nothing else tells it from a whole one.
    expect(await eachTarFile(chunked(archive.slice(0, -1024)), () => true, none)).toBe(false);
  });

  it('gives a symbolic link as git stores one, when asked', async () => {
    const archive = tar([
      { path: 'top/a.md', bytes: bytes('a') },
      { path: 'top/link.md', bytes: null, link: 'a.md' },
    ]);
    const seen: Record<string, string> = {};
    await eachTarFile(
      chunked(archive),
      () => true,
      ({ path }, file) => void (seen[path] = decoder.decode(file)),
      { strip: 1, links: true },
    );
    expect(seen).toEqual({ 'a.md': 'a', 'link.md': 'a.md' });
    expect((await readTar(chunked(archive), () => true, { strip: 1 })).has('link.md')).toBe(false);
  });

  it('stops at a stream cut short, with what it read', async () => {
    const archive = tar([
      { path: 'top/a.md', bytes: bytes('a') },
      { path: 'top/b.md', bytes: new Uint8Array(2000) },
    ]);
    const files = await readTar(chunked(archive.slice(0, 2048)), () => true, { strip: 1 });
    expect([...files.keys()]).toEqual(['a.md']);
  });
});
