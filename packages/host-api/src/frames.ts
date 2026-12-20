/** Sandboxed plugin frames and page-folder host contracts (PEN-296, PEN-333, PEN-334). */

/** What a plugin frame may reach, for `frames.sign` (the signer adds its time and nonce). */
export interface DesktopFrameRequest {
  readonly kind: 'plugin' | 'page';
  readonly network: readonly string[];
  readonly frames: boolean;
  /** A shipped plugin's folder on the app's origin, its files loaded by URL (P11). */
  readonly assets?: string;
}

export interface DesktopFrames {
  sign(
    request: DesktopFrameRequest,
  ): Promise<{ readonly url: string; readonly token: string } | null>;
}

/** A page's file as it crosses to its folder and back (PEN-334): null bytes, removed. */
export type PageFolderChange = readonly [path: string, bytes: Uint8Array | null];

/** A page's folder, opened: where it is, and what was saved there while Penmoss was closed. */
export interface PageFolderOpened {
  readonly path: string;
  readonly changes: readonly PageFolderChange[];
}

/** What opens a page's folder: Finder, VS Code, or TextEdit (its entry file). */
export type PageFolderApp = 'finder' | 'vscode' | 'textedit';

/** What this Mac has: VS Code, and the terminals Launch Claude Code can start (PEN-333). */
export interface PageFolderApps {
  readonly vscode: boolean;
  readonly terminals: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}
