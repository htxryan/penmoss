/**
 * New Base waiting for its steps (PEN-274): the notebook's ⋯ menu, a folder's New Base Here… and
 * the `base.new` command ask for Guided New Base in their notebook and folder, and the command
 * overlays, which own the dialog, open it (as Move to Folder's `move-request.ts`).
 */
import type { Source } from '../sources/registry';

export interface NewBaseAsk {
  /** The notebook the base goes in (null: the scope the overlays are in). */
  readonly source: Source | null;
  /** The folder it goes in, and its notes start from; null for the top level. */
  readonly folderId: string | null;
}

class NewBaseRequest {
  private current: NewBaseAsk | null = null;
  private readonly listeners = new Set<() => void>();

  get = (): NewBaseAsk | null => this.current;

  set(ask: NewBaseAsk | null): void {
    this.current = ask;
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

export const newBaseRequest = new NewBaseRequest();
