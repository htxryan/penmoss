/** Web clips on the Mac (PEN-213): which addresses the clip session may reach. */
import { describe, expect, it } from 'vitest';
import { ClipGuard, readAtMost, reasonOfError } from '../../src/clip-guard';

const dns: Record<string, readonly string[]> = {
  'example.com': ['93.184.216.34'],
  'both.example': ['93.184.216.34', '10.0.0.1'],
  'inside.example': ['192.168.1.20'],
  'v6.example': ['2606:2800:220:1:248:1893:25c8:1946'],
  'rebind.example': ['127.0.0.1'],
};
const resolve = (host: string): Promise<readonly string[]> => {
  const found = dns[host];
  return found ? Promise.resolve(found) : Promise.reject(new Error('ENOTFOUND'));
};

describe('ClipGuard', () => {
  it('lets public addresses through, by name or as an address', async () => {
    const guard = new ClipGuard(resolve);
    for (const url of ['https://example.com/a', 'http://v6.example/', 'https://93.184.216.34/']) {
      expect(await guard.check(url), url).toBeNull();
    }
  });

  it('refuses a name with any private address, and this Mac', async () => {
    const guard = new ClipGuard(resolve);
    for (const url of [
      'https://both.example/',
      'https://inside.example/',
      'https://rebind.example/',
      'https://localhost:8080/',
      'http://127.0.0.1/',
      'http://169.254.169.254/latest/meta-data',
      'https://[::1]/',
    ]) {
      expect(await guard.check(url), url).toBe('address');
    }
  });

  it('refuses other schemes and names that do not resolve', async () => {
    const guard = new ClipGuard(resolve);
    expect(await guard.check('file:///etc/hosts')).toBe('scheme');
    expect(await guard.check('penmoss://app/')).toBe('scheme');
    expect(await guard.check('not a url')).toBe('scheme');
    expect(await guard.check('https://nowhere.example/')).toBe('network');
  });

  it('remembers a name for a minute', async () => {
    let now = 0;
    let asked = 0;
    const guard = new ClipGuard(
      async (host) => {
        asked++;
        return resolve(host);
      },
      false,
      () => now,
    );
    await guard.check('https://example.com/a');
    await guard.check('https://example.com/b');
    expect(asked).toBe(1);
    now = 61_000;
    await guard.check('https://example.com/c');
    expect(asked).toBe(2);
  });

  it('lets the suite reach its fixture site on this Mac when told to', async () => {
    const guard = new ClipGuard(resolve, true);
    expect(await guard.check('http://127.0.0.1:4321/page')).toBeNull();
    expect(await guard.check('http://localhost:4321/page')).toBeNull();
    expect(await guard.check('https://inside.example/')).toBe('address');
  });
});

describe('reasonOfError', () => {
  it('reads Chromium’s errors', () => {
    expect(reasonOfError('net::ERR_INTERNET_DISCONNECTED')).toBe('offline');
    expect(reasonOfError('TimeoutError The operation was aborted')).toBe('timeout');
    expect(reasonOfError('net::ERR_TOO_MANY_REDIRECTS')).toBe('redirects');
    expect(reasonOfError('net::ERR_NAME_NOT_RESOLVED')).toBe('network');
  });
});

describe('readAtMost', () => {
  const stream = (...parts: number[]) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const size of parts) controller.enqueue(new Uint8Array(size).fill(1));
        controller.close();
      },
    });

  it('reads a body up to its limit, and refuses a longer one', async () => {
    expect((await readAtMost(stream(3, 4), 7))?.byteLength).toBe(7);
    expect(await readAtMost(stream(3, 5), 7)).toBeNull();
    expect((await readAtMost(null, 7))?.byteLength).toBe(0);
  });
});
