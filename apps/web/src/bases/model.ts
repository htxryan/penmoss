/**
 * A base's page's data (PEN-269): the base's document as it changes, the properties its views
 * can show with their types, and the edits a view's tools make to the document.
 */
import {
  type BaseDefinition,
  type BaseFilter,
  type BaseProperty,
  type BaseView,
  type ConditionKind,
  type FilterGroup,
  cleanView,
  filterOfTree,
  filterTree,
  propertyConditionKind,
} from '@penmoss/core/bases';
import type { PropertySchema } from '@penmoss/core/properties';
import { readBase, setFilters, setView } from '@penmoss/model/base';
import { readTitle } from '@penmoss/model/note';
import type * as Y from '@y/y';
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useNotes } from '../notes/hooks';
import type { OpenNote } from '../notes/open-note';

/** The base's document, open while the page shows, and its title and definition as they are. */
export function useOpenBase(id: string): {
  readonly open: OpenNote | null;
  readonly title: string;
  readonly base: BaseDefinition | null;
} {
  const notes = useNotes();
  const [open, setOpen] = useState<OpenNote | null>(null);
  useEffect(() => {
    const note = notes.openNote(id);
    let live = true;
    void note.ready.then(() => {
      if (live) setOpen(note);
    });
    return () => {
      live = false;
      setOpen(null);
      note.close();
    };
  }, [notes, id]);
  const read = () =>
    open ? JSON.stringify([readTitle(open.replica.doc), readBase(open.replica.doc)]) : '';
  const subscribe = (listener: () => void) => {
    if (!open) return () => undefined;
    open.replica.doc.on('update', listener);
    return () => open.replica.doc.off('update', listener);
  };
  const state = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => {
    if (!open || !state) return { open: null, title: '', base: null };
    const [title, base] = JSON.parse(state) as [string, BaseDefinition];
    return { open, title, base };
  }, [open, state]);
}

// ---------------------------------------------------------------------------------------------
// Edits

/** Writes a view back, keeping its place among the views. */
export function saveView(doc: Y.Doc, view: BaseView): void {
  setView(doc, view);
}

/** Where a filter applies: the base's own ("All Views") or the view's ("This View"). */
export type FilterScope = 'all' | 'view';

/** A filter as the builder edits it. */
export function treeOf(base: BaseDefinition, view: BaseView, scope: FilterScope): FilterGroup {
  return filterTree(scope === 'all' ? base.filters : view.filters);
}

/** Saves the builder's tree as the base's filter or the view's. */
export function saveTree(doc: Y.Doc, view: BaseView, scope: FilterScope, tree: FilterGroup): void {
  const filter: BaseFilter | undefined = filterOfTree(tree);
  if (scope === 'all') setFilters(doc, filter ?? null);
  else saveView(doc, cleanView({ ...view, filters: filter }));
}

/** What a condition's controls need to know beyond the condition. */
export interface BuilderContext {
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  /** Every folder's path, for Is In. */
  readonly folders: readonly string[];
}

/** The kind of condition a property takes here. */
export function kindOf(context: BuilderContext, property: string): ConditionKind {
  return propertyConditionKind(context.properties, property);
}

/**
 * A menu placed in the window rather than under its button (`.bx-winmenu`): above or below,
 * whichever has more room. For a menu inside something that scrolls or clips, such as the view
 * tabs' strip or the summary row at the table's foot.
 */
export function useWindowMenu(width = 176) {
  const anchor = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({});
  const onOpenChange = (open: boolean) => {
    const box = anchor.current?.getBoundingClientRect();
    if (!open || !box) return;
    const below = window.innerHeight - box.bottom - 8;
    const above = box.top - 8;
    const px = (n: number) => `${Math.round(n)}px`;
    setStyle({
      ...(box.left + width > window.innerWidth
        ? { '--bx-mr': px(window.innerWidth - box.right) }
        : { '--bx-ml': px(box.left) }),
      ...(below >= above
        ? { '--bx-mt': px(box.bottom + 4), '--bx-mh': px(below) }
        : { '--bx-mb': px(window.innerHeight - box.top + 4), '--bx-mh': px(above) }),
    } as CSSProperties);
  };
  return { anchor, style, onOpenChange };
}
