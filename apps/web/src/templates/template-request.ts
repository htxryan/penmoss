/**
 * New Note from Template… and Insert Template… waiting for their picker (PEN-363): the palette,
 * the New menus, the slash menu and the note's menu ask for it, and the command overlays, which
 * own the picker, open it (as New Page…'s `new-item-request.ts`).
 */
import type { Source } from '../sources/registry';

export type TemplateAsk =
  | {
      readonly mode: 'new';
      /** The notebook the note goes in (null: the scope the overlays are in). */
      readonly source: Source | null;
      /** The folder it goes in; null for the top level. */
      readonly folderId: string | null;
      /** The template, when it is known (a folder's template): no picker shows. */
      readonly templateId?: string;
    }
  | { readonly mode: 'insert'; readonly noteId: string };

class TemplateRequest {
  private current: TemplateAsk | null = null;
  private readonly listeners = new Set<() => void>();

  get = (): TemplateAsk | null => this.current;

  set(ask: TemplateAsk | null): void {
    this.current = ask;
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

export const templateRequest = new TemplateRequest();
