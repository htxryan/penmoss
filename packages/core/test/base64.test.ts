import { describe, expect, it } from 'vitest';
import { fromBase64, fromBase64Url, toBase64, toBase64Url } from '../src/base64';

describe('base64', () => {
  it('round-trips empty, short, binary and >64 KB buffers', () => {
    for (const length of [0, 1, 2, 3, 256, 70_000]) {
      const bytes = new Uint8Array(length);
      for (let i = 0; i < length; i += 1) bytes[i] = (i * 31 + 7) & 0xff;
      const encoded = toBase64(bytes);
      expect(fromBase64(encoded)).toEqual(bytes);
    }
  });

  it('ignores ASCII whitespace when decoding', () => {
    const bytes = new TextEncoder().encode('hello world');
    const encoded = toBase64(bytes);
    const spaced = `${encoded.slice(0, 4)}\n  ${encoded.slice(4)}\r\n`;
    expect(fromBase64(spaced)).toEqual(bytes);
  });

  it('round-trips base64url without +, / or = padding', () => {
    const bytes = new Uint8Array([0xfb, 0xff, 0xfe, 0x00, 0x01]);
    const url = toBase64Url(bytes);
    expect(url).not.toMatch(/[+/=]/);
    expect(fromBase64Url(url)).toEqual(bytes);
  });
});
