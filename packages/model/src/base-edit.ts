/**
 * Changes to a base (PEN-271, B13): each thing a view's tools, the view tabs and Base Settings
 * do, as one structured change applied to the base's document. Android's engine page applies
 * them for the phone's sheets, and agents' `update_base` takes the same changes, so every client
 * edits a base the same way the Mac's page does. Also where New Note puts a note (B10).
 */
import {
  type BaseDefinition,
  type BaseView,
  type FilterGroup,
  type JsonValue,
  isLayoutType,
  cleanView,
  duplicateView,
  filterOfTree,
  itemFromExpression,
  newView,
  pinnedByFilters,
  sortByColumn,
  viewNameProblem,
  withSetting,
} from '@penmoss/core/bases';
import type { PropertySchema, PropertyValue } from '@penmoss/core/properties';
import { folderPaths } from '@penmoss/core/workspace';
import type * as Y from '@y/y';
import { ModelError } from './errors';
import {
  readBase,
  removeView,
  setFilters,
  setFormula,
  setNewNotesIn,
  setPropertyConfig,
  setView,
} from './base';
import type { WorkspaceSnapshot } from './workspace';

/** The view keys a change may set directly; every other key is a setting (`setSetting`). */
const VIEW_KEYS = ['order', 'sort', 'groupBy', 'groupOrder', 'summaries', 'limit'] as const;
type ViewKey = (typeof VIEW_KEYS)[number];

/** One change to a base. A view is named by its id or its name (any case). */
export type BaseChange =
  | { readonly op: 'addView'; readonly name: string; readonly layout: string }
  | { readonly op: 'duplicateView'; readonly view: string }
  | { readonly op: 'renameView'; readonly view: string; readonly name: string }
  | { readonly op: 'deleteView'; readonly view: string }
  /** Puts a view before another (`before`), or last with null (PEN-311 item 12). */
  | { readonly op: 'moveView'; readonly view: string; readonly before: string | null }
  | {
      readonly op: 'setView';
      readonly view: string;
      readonly key: ViewKey;
      /** null takes the key out. */
      readonly value: JsonValue;
    }
  | {
      readonly op: 'setSetting';
      readonly view: string;
      readonly key: string;
      readonly value: JsonValue;
    }
  | {
      readonly op: 'sortColumn';
      readonly view: string;
      readonly property: string;
      readonly add?: boolean;
    }
  | {
      readonly op: 'setFilter';
      /** `all`: the base's own filter (All Views); `view`: the view's (This View). */
      readonly scope: 'all' | 'view';
      readonly view?: string;
      /** The builder's tree, or else one expression (Edit as Formula); neither clears it. */
      readonly tree?: FilterGroup;
      readonly expression?: string;
    }
  | { readonly op: 'setFormula'; readonly name: string; readonly expression: string | null }
  | { readonly op: 'setDisplayName'; readonly property: string; readonly name: string | null }
  /** A folder id, `/` for the top level, or null for Automatic. */
  | { readonly op: 'setNewNotesIn'; readonly folderId: string | null };

export type BaseChangeErrorCode = 'view_not_found' | 'invalid_change' | 'last_view';

/** Why a change can't be made, said as the app says it. */
export class BaseChangeError extends ModelError<BaseChangeErrorCode> {
  constructor(code: BaseChangeErrorCode, message: string) {
    super(code, message, 'BaseChangeError');
  }
}

/** The view a change names, by id or by name (any case). */
export function findView(base: BaseDefinition, wanted: string): BaseView | undefined {
  const name = wanted.trim().toLowerCase();
  return (
    base.views.find((view) => view.id === wanted) ??
    base.views.find((view) => view.name.trim().toLowerCase() === name)
  );
}

function viewOf(base: BaseDefinition, wanted: string | undefined): BaseView {
  const view = wanted === undefined ? undefined : findView(base, wanted);
  if (!view) throw new BaseChangeError('view_not_found', 'The base has no view by that name.');
  return view;
}

/**
 * Applies one change to the base's document in one transaction. Returns the id of the view it
 * made or changed (a new view's, so the screen can show it), or null.
 */
export function applyBaseChange(
  doc: Y.Doc,
  change: BaseChange,
  schema: PropertySchema = {},
  origin: unknown = null,
): string | null {
  const base = readBase(doc);
  let shown: string | null = null;
  doc.transact(() => {
    switch (change.op) {
      case 'addView': {
        const problem = viewNameProblem(base.views, change.name);
        if (problem) throw new BaseChangeError('invalid_change', problem);
        if (!isLayoutType(change.layout)) {
          throw new BaseChangeError(
            'invalid_change',
            'A view is a Table, a Board, Cards, a List or a plugin’s layout, such as map.',
          );
        }
        const view = newView(base, change.name, change.layout, schema);
        setView(doc, view);
        shown = view.id;
        break;
      }
      case 'duplicateView': {
        const view = viewOf(base, change.view);
        const copy = duplicateView(base, view);
        const at = base.views.indexOf(view);
        setView(doc, copy, null, base.views[at + 1]?.id ?? null);
        shown = copy.id;
        break;
      }
      case 'renameView': {
        const view = viewOf(base, change.view);
        const problem = viewNameProblem(base.views, change.name, view.id);
        if (problem) throw new BaseChangeError('invalid_change', problem);
        setView(doc, { ...view, name: change.name.trim() });
        shown = view.id;
        break;
      }
      case 'moveView': {
        const view = viewOf(base, change.view);
        const before = change.before === null ? null : viewOf(base, change.before);
        if (before?.id !== view.id) setView(doc, view, null, before ? before.id : null);
        shown = view.id;
        break;
      }
      case 'deleteView': {
        const view = viewOf(base, change.view);
        if (base.views.length <= 1) {
          throw new BaseChangeError('last_view', 'A base keeps at least one view.');
        }
        removeView(doc, view.id);
        break;
      }
      case 'setView': {
        const view = viewOf(base, change.view);
        if (!(VIEW_KEYS as readonly string[]).includes(change.key)) {
          throw new BaseChangeError('invalid_change', `A view has no ${change.key} to set.`);
        }
        setView(
          doc,
          cleanView({ ...view, [change.key]: change.value === null ? undefined : change.value }),
        );
        shown = view.id;
        break;
      }
      case 'setSetting': {
        const view = viewOf(base, change.view);
        if (['id', 'type', 'name', 'filters', ...VIEW_KEYS].includes(change.key)) {
          throw new BaseChangeError('invalid_change', `${change.key} isn’t a view setting.`);
        }
        setView(doc, withSetting(view, change.key, change.value ?? undefined));
        shown = view.id;
        break;
      }
      case 'sortColumn': {
        const view = viewOf(base, change.view);
        setView(
          doc,
          cleanView({ ...view, sort: sortByColumn(view, change.property, !!change.add) }),
        );
        shown = view.id;
        break;
      }
      case 'setFilter': {
        // An expression of `true`, as Edit as Formula shows no filter, clears it, as on the Mac.
        const text = change.expression?.trim() ?? '';
        const filter =
          change.tree !== undefined
            ? filterOfTree(change.tree)
            : text !== '' && text !== 'true'
              ? filterOfTree({ kind: 'group', mode: 'all', items: [itemFromExpression(text)] })
              : undefined;
        if (change.scope === 'all') setFilters(doc, filter ?? null);
        else {
          const view = viewOf(base, change.view);
          setView(doc, cleanView({ ...view, filters: filter }));
          shown = view.id;
        }
        break;
      }
      case 'setFormula':
        setFormula(doc, change.name, change.expression);
        break;
      case 'setDisplayName': {
        const config = { ...base.properties[change.property] };
        const name = change.name?.trim() ?? '';
        if (name) config['displayName'] = name;
        else delete config['displayName'];
        setPropertyConfig(doc, change.property, config);
        break;
      }
      case 'setNewNotesIn':
        setNewNotesIn(doc, change.folderId);
        break;
    }
  }, origin);
  return shown;
}

// ---------------------------------------------------------------------------------------------
// New Note (B10)

/** New Notes Go In's value for the top level (a folder id otherwise; absent: Automatic). */
export const TOP_LEVEL = '/';

/** Where New Note puts a note: a folder id (null: the top level), and its name for the toast. */
export interface NewNotePlace {
  readonly folderId: string | null;
  readonly name: string;
  /** Whether it is Automatic's choice rather than a folder set in Base Settings. */
  readonly automatic: boolean;
}

/** The folder whose path (`Reading/Sci-Fi`) is `path`, or undefined. */
export function folderByPath(snapshot: WorkspaceSnapshot, path: string): string | undefined {
  const wanted = path.replace(/^\/+|\/+$/g, '').toLowerCase();
  const pathOf = folderPaths(snapshot.folders);
  return snapshot.folders.find((folder) => (pathOf(folder.id) ?? '').toLowerCase() === wanted)?.id;
}

const nameOf = (snapshot: WorkspaceSnapshot, folderId: string | null) =>
  folderId === null
    ? 'the top level'
    : (snapshot.folders.find((folder) => folder.id === folderId)?.name ?? 'the top level');

/** Automatic's folder: the one the filters name, or else the base's own. */
export function automaticPlace(
  snapshot: WorkspaceSnapshot,
  base: BaseDefinition,
  view: BaseView | undefined,
  baseId: string,
): NewNotePlace {
  const pinned = pinnedByFilters([base.filters, view?.filters]);
  const named = pinned.folder !== null ? folderByPath(snapshot, pinned.folder) : undefined;
  const folderId = named ?? snapshot.notes.find((note) => note.id === baseId)?.folderId ?? null;
  return { folderId, name: nameOf(snapshot, folderId), automatic: true };
}

/** Where New Note puts a note: the folder Base Settings names while it exists, else Automatic. */
export function newNotePlace(
  snapshot: WorkspaceSnapshot,
  base: BaseDefinition,
  view: BaseView | undefined,
  baseId: string,
): NewNotePlace {
  const set = base.newNotesIn;
  if (set === TOP_LEVEL) return { folderId: null, name: 'the top level', automatic: false };
  if (set && snapshot.folders.some((folder) => folder.id === set)) {
    return { folderId: set, name: nameOf(snapshot, set), automatic: false };
  }
  return automaticPlace(snapshot, base, view, baseId);
}

/** The properties a new note made in `view` starts with (and a lane's own, `extra`). */
export function newNoteProperties(
  base: BaseDefinition,
  view: BaseView | undefined,
  extra: Readonly<Record<string, PropertyValue>> = {},
): Record<string, PropertyValue> {
  return { ...pinnedByFilters([base.filters, view?.filters]).properties, ...extra };
}
