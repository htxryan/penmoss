/**
 * Whether safeStorage really encrypts what the Mac app seals: git notebooks' tokens and writer
 * secrets (A853), the person's GitHub token (A1012), and AI provider keys (A1656). On Linux its
 * `basic_text` backend (no keyring) uses a fixed key, which is no better than plain text. Only an
 * unpackaged test build may accept it (`PENMOSS_TEST_BASIC_TEXT_STORAGE`, config.ts), since CI's
 * xvfb has no keyring.
 */
export function encryptionUsable(options: {
  readonly platform: NodeJS.Platform;
  readonly available: boolean;
  readonly backend: string;
  readonly allowBasicText?: boolean;
}): boolean {
  if (!options.available) return false;
  if (options.platform !== 'linux') return true;
  return options.backend !== 'basic_text' || options.allowBasicText === true;
}

export interface SafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  getSelectedStorageBackend(): string;
  encryptStringAsync(plain: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ readonly result: string }>;
}

export interface Sealer {
  readonly seal: (plain: string) => Promise<string | null>;
  readonly unseal: (sealed: string) => Promise<string | null>;
}

/** One keychain sealer shared by gitNotebooks, githubToken, and aiProviders in `services.ts`. */
export function createSealer(
  storage: SafeStorageLike,
  options: { readonly platform: NodeJS.Platform; readonly allowBasicText?: boolean },
): Sealer {
  const usable = async (): Promise<boolean> =>
    encryptionUsable({
      platform: options.platform,
      available: await storage.isAsyncEncryptionAvailable(),
      backend: options.platform === 'linux' ? storage.getSelectedStorageBackend() : 'unknown',
      ...(options.allowBasicText !== undefined ? { allowBasicText: options.allowBasicText } : {}),
    });

  return {
    seal: async (plain) =>
      (await usable()) ? (await storage.encryptStringAsync(plain)).toString('base64') : null,
    unseal: async (sealed) => {
      if (!(await usable())) return null;
      return (await storage.decryptStringAsync(Buffer.from(sealed, 'base64'))).result;
    },
  };
}
