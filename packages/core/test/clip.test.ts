/** Web clips (PEN-213): limits, reasons, the link in a capture, and decoding a page. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CLIP_LIMITS,
  CLIP_REASONS,
  ClipError,
  clipProblem,
  decodePage,
  isClipReason,
  isPageType,
  linkIn,
} from '../src/clip';

/** Texts and the link in each, for both clients (`clip-v1.json`'s `links`). */
const LINK_CASES: readonly (readonly [string, string | null])[] = [
  ['https://example.com/a', 'https://example.com/a'],
  ['Read https://example.com/a, then http://b.example', 'https://example.com/a'],
  ['(see https://example.com/a).', 'https://example.com/a'],
  ['https://en.wikipedia.org/wiki/Oak_(tree)', 'https://en.wikipedia.org/wiki/Oak_(tree)'],
  ['“https://example.com/a”', 'https://example.com/a'],
  ['Title\nhttps://example.com/a?b=1#c', 'https://example.com/a?b=1#c'],
  ['HTTPS://EXAMPLE.COM/A', 'HTTPS://EXAMPLE.COM/A'],
  ['', null],
  ['buy milk', null],
  ['example.com', null],
  ['ftp://example.com', null],
  ['https://', null],
  ['mailto:a@b.c', null],
];

describe('linkIn', () => {
  it('finds the link in every shared case', () => {
    for (const [text, link] of LINK_CASES) expect(linkIn(text), text).toBe(link);
  });

  it('finds the first web address, without the punctuation after it', () => {
    expect(linkIn('https://example.com/a')).toBe('https://example.com/a');
    expect(linkIn('Read https://example.com/a, then http://b.example')).toBe(
      'https://example.com/a',
    );
    expect(linkIn('(see https://example.com/a).')).toBe('https://example.com/a');
    expect(linkIn('https://en.wikipedia.org/wiki/Oak_(tree)')).toBe(
      'https://en.wikipedia.org/wiki/Oak_(tree)',
    );
    expect(linkIn('“https://example.com/a”')).toBe('https://example.com/a');
    expect(linkIn('Title\nhttps://example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c');
  });

  it('finds nothing in text without one', () => {
    for (const text of [
      '',
      'buy milk',
      'example.com',
      'ftp://example.com',
      'https://',
      'mailto:a@b.c',
    ]) {
      expect(linkIn(text), text).toBeNull();
    }
  });
});

describe('reasons', () => {
  it('says why a page couldn’t be saved', () => {
    expect(clipProblem('status', 404)).toBe('Couldn’t save the page: the site answered 404.');
    expect(new ClipError('timeout').message).toBe('the site took too long to answer');
    expect(isClipReason('size')).toBe(true);
    expect(isClipReason('toString')).toBe(false);
  });

  it('writes the limits and reasons for Android (clip-v1.json)', () => {
    const file = join(import.meta.dirname, '../../../apps/android/contract/clip-v1.json');
    const contract = { version: 1, limits: CLIP_LIMITS, reasons: CLIP_REASONS, links: LINK_CASES };
    if (process.env['PENMOSS_WRITE_CONTRACTS'] === '1') {
      writeFileSync(file, `${JSON.stringify(contract, null, 2)}\n`);
    }
    // Compared as data: Prettier lays the file out.
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(JSON.stringify(contract)));
  });
});

describe('decodePage', () => {
  const latin1 = Uint8Array.from([...'<p>caf'].map((c) => c.charCodeAt(0)).concat([0xe9, 0x3c]));
  it('uses the Content-Type’s charset, then a <meta>, then UTF-8', () => {
    expect(decodePage(latin1, 'text/html; charset=windows-1252')).toBe('<p>café<');
    const meta = new TextEncoder().encode('<meta charset="iso-8859-1">');
    expect(decodePage(Uint8Array.from([...meta, ...latin1]), 'text/html')).toContain('café');
    expect(decodePage(new TextEncoder().encode('<p>café'), null)).toBe('<p>café');
    expect(decodePage(new TextEncoder().encode('<p>x'), 'text/html; charset=bogus-9')).toBe('<p>x');
  });

  it('knows a web page’s type', () => {
    expect(isPageType('text/html; charset=utf-8')).toBe(true);
    expect(isPageType('application/xhtml+xml')).toBe(true);
    expect(isPageType(null)).toBe(true);
    expect(isPageType('application/pdf')).toBe(false);
    expect(isPageType('image/png')).toBe(false);
  });
});

it('keeps the screenshot within Chromium’s tallest capture', () => {
  expect(CLIP_LIMITS.screenshotHeight).toBeLessThanOrEqual(16_384);
});
