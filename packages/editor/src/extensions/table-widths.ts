/**
 * Column widths (PEN-364): dragging a header cell's right edge sets its column's width, on this
 * device only, never in the note (GFM has no widths). Each table is known by its header row's
 * text and its place among tables with the same header, as folds are known by their text.
 */
import type { Node as PMNode } from '@tiptap/pm/model';

/** Where a note's column widths are kept on this device; in memory by default. */
export interface TableWidths {
  /** The widths of the table keyed `key`, in pixels by column (null: as wide as it needs). */
  get(key: string): readonly (number | null)[] | undefined;
  /** Keeps the widths, or forgets them (null, or every column back to its own width). */
  set(key: string, widths: readonly (number | null)[] | null): void;
}

/** The narrowest a column can be dragged, in pixels. */
export const MIN_COLUMN_WIDTH = 48;
/** The widest a column can be dragged, in pixels. */
export const MAX_COLUMN_WIDTH = 2000;
/** Tables remembered per note; the oldest are forgotten first. */
const MAX_TABLES_PER_NOTE = 50;
const MAX_KEY = 300;

/** Widths kept until the page closes. */
export function memoryTableWidths(): TableWidths {
  const kept = new Map<string, readonly (number | null)[]>();
  return {
    get: (key) => kept.get(key),
    set: (key, widths) => {
      if (widths && widths.some((width) => width !== null)) kept.set(key, widths);
      else kept.delete(key);
    },
  };
}

type WidthStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function parse(stored: string | null): Record<string, (number | null)[]> {
  try {
    const parsed: unknown = JSON.parse(stored ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, (number | null)[]> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!Array.isArray(value) || key.length > MAX_KEY) continue;
      out[key] = value.map((width: unknown) =>
        typeof width === 'number' && Number.isFinite(width)
          ? Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)))
          : null,
      );
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * A note's widths in `storage` (the page's `localStorage`, on the Mac, the web and Android's
 * editor page), under `penmoss.tableWidths.<note id>`. Storage that is missing or throws (a
 * private window) keeps them until the page closes.
 */
export function storedTableWidths(noteId: string, storage: WidthStorage | null): TableWidths {
  const name = `penmoss.tableWidths.${noteId}`;
  const memory = memoryTableWidths();
  const read = () => {
    try {
      return parse(storage?.getItem(name) ?? null);
    } catch {
      return {};
    }
  };
  return {
    get: (key) => memory.get(key) ?? read()[key],
    set: (key, widths) => {
      memory.set(key, widths);
      const all = read();
      delete all[key];
      if (widths && widths.some((width) => width !== null)) all[key] = [...widths];
      // Newest last: past the limit, the oldest go.
      const keys = Object.keys(all);
      for (const old of keys.slice(0, Math.max(0, keys.length - MAX_TABLES_PER_NOTE))) {
        delete all[old];
      }
      try {
        if (Object.keys(all).length === 0) storage?.removeItem(name);
        else storage?.setItem(name, JSON.stringify(all));
      } catch {
        // Kept in memory: storage is full or blocked.
      }
    },
  };
}

/** The keys of a document's tables, found once per document: every table view asks. */
const keysOf = new WeakMap<PMNode, Map<number, string>>();

/** Each table's key in `doc`, by position: its header row's text and its place among equals. */
export function tableKeys(doc: PMNode): Map<number, string> {
  const known = keysOf.get(doc);
  if (known) return known;
  const keys = new Map<number, string>();
  keysOf.set(doc, keys);
  const seen = new Map<string, number>();
  doc.descendants((node, pos) => {
    if (node.type.spec['tableRole'] !== 'table') return true;
    const header: string[] = [];
    node.firstChild?.forEach((cell) => header.push(cell.textContent.trim()));
    const text = header.join('|').slice(0, 200);
    const n = seen.get(text) ?? 0;
    seen.set(text, n + 1);
    keys.set(pos, `#t|${text}|${n}`);
    return false;
  });
  return keys;
}
