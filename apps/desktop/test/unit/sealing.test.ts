import { describe, expect, it } from 'vitest';
import { createSealer, encryptionUsable } from '../../src/sealing';

// What seals git notebooks' tokens and the GitHub token (A853, A1012): safeStorage, only where it
// really encrypts.

describe('sealing with safeStorage', () => {
  it('treats Linux’s basic_text backend as no encryption (only a test build may opt in)', () => {
    expect(encryptionUsable({ platform: 'darwin', available: true, backend: 'unknown' })).toBe(
      true,
    );
    expect(encryptionUsable({ platform: 'darwin', available: false, backend: 'unknown' })).toBe(
      false,
    );
    expect(
      encryptionUsable({ platform: 'linux', available: true, backend: 'gnome_libsecret' }),
    ).toBe(true);
    expect(encryptionUsable({ platform: 'linux', available: true, backend: 'basic_text' })).toBe(
      false,
    );
    expect(
      encryptionUsable({
        platform: 'linux',
        available: true,
        backend: 'basic_text',
        allowBasicText: true,
      }),
    ).toBe(true);
  });

  it('seals and unseals round-trip when usable, and returns null otherwise', async () => {
    const fakeStorage = {
      available: true,
      backend: 'gnome_libsecret',
      isAsyncEncryptionAvailable() {
        return Promise.resolve(this.available);
      },
      getSelectedStorageBackend() {
        return this.backend;
      },
      encryptStringAsync: (plain: string) => Promise.resolve(Buffer.from(`enc:${plain}`, 'utf8')),
      decryptStringAsync: (buf: Buffer) =>
        Promise.resolve({ result: buf.toString('utf8').replace(/^enc:/, '') }),
    };

    const macSealer = createSealer(fakeStorage, { platform: 'darwin' });
    const sealed = await macSealer.seal('secret-token');
    expect(sealed).not.toBeNull();
    expect(await macSealer.unseal(sealed!)).toBe('secret-token');

    fakeStorage.backend = 'basic_text';
    const linuxSealer = createSealer(fakeStorage, { platform: 'linux' });
    expect(await linuxSealer.seal('secret-token')).toBeNull();
    expect(await linuxSealer.unseal(sealed!)).toBeNull();
  });
});
