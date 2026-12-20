/** Browser extension native messaging host contract (PEN-256, A1910). */

/** One macOS browser's native messaging host connection state (PEN-256, A1910). */
interface BrowserExtensionConnection {
  readonly id: string;
  readonly name: string;
  readonly kind: 'chromium' | 'firefox';
  readonly installed: boolean;
  readonly connected: boolean;
  readonly stale: boolean;
  readonly manifestPath: string;
}

export interface ExtensionHostStatus {
  readonly wrapperPath: string;
  readonly wrapperState: 'installed' | 'stale' | 'missing';
  readonly browsers: readonly BrowserExtensionConnection[];
}

export interface DesktopExtensionHost {
  status(): Promise<ExtensionHostStatus | null>;
  connect(): Promise<ExtensionHostStatus | null>;
  disconnect(): Promise<ExtensionHostStatus | null>;
}
