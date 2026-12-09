/**
 * New <Kind>… waiting for its dialog (PEN-297 T6): New Page… from the palette, the File menu
 * and the sidebar's menus asks for it in its notebook and folder, and the command overlays,
 * which own the dialog, open it (as New Base's `new-base-request.ts`).
 */
import type { KindManifest } from '@penmoss/plugins';
import type { Source } from '../sources/registry';

export interface NewItemAsk {
  /** The notebook the item goes in (null: the scope the overlays are in). */
  readonly source: Source | null;
  /** The folder it goes in; null for the top level. */
  readonly folderId: string | null;
  readonly pluginId: string;
  readonly kind: KindManifest;
}

class NewItemRequest {
  private current: NewItemAsk | null = null;
  private readonly listeners = new Set<() => void>();

  get = (): NewItemAsk | null => this.current;

  set(ask: NewItemAsk | null): void {
    this.current = ask;
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

export const newItemRequest = new NewItemRequest();
