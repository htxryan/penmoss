/** The part of `window.penmoss` (the plug-in API, v1) the drawing editor uses. */
export interface Penmoss {
  call(method: string, params?: unknown): Promise<unknown>;
  on(event: string, listener: (data: unknown) => void): () => void;
}

/** What `block.open` answers. */
export interface BlockOpen {
  readonly source: Uint8Array | null;
  readonly title: string;
  readonly dark: boolean;
  readonly picture: string;
  /** Whether the app takes Save To… and Export Image… (`ui.saveFile`). */
  readonly saveFile: boolean;
  /** Render mode (PEN-296 T5): answer with the source's picture at once, showing nothing. */
  readonly render?: boolean;
}
