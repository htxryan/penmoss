/** Marks as wrapping elements, and the attributes a Penmoss slice may carry through a paste (T15). */
import { CALLOUT_TYPE, type Context, type Marks, PENMOSS_MARKER, type Scope } from './context';

/** Wraps output in `<strong>`, `<em>`, `<s>` or `<code>` for marks the element turns on. */
export function wrapMarks(
  target: Element,
  changes: Partial<Marks>,
  scope: Scope,
  ctx: Context,
): { target: Element; scope: Scope } {
  const marks = { ...scope.marks };
  let current = target;
  const add = (name: keyof Marks, tag: string) => {
    if (changes[name] === true && !marks[name]) {
      const wrapper = ctx.out.createElement(tag);
      current.append(wrapper);
      current = wrapper;
      marks[name] = true;
    }
  };
  add('bold', 'strong');
  add('italic', 'em');
  add('strike', 's');
  add('code', 'code');
  return { target: current, scope: { ...scope, marks } };
}

/**
 * Keeps ProseMirror's slice marker (and Penmoss's, when trusted) on the
 * element that carried it, if its context is valid (see `sliceMarker`).
 */
export function copySlice(from: Element, to: Element, ctx: Context): void {
  const slice = sliceMarker(from.getAttribute('data-pm-slice'));
  if (!slice) return;
  to.setAttribute('data-pm-slice', slice);
  if (ctx.marker && from.getAttribute(PENMOSS_MARKER) === ctx.marker) {
    to.setAttribute(PENMOSS_MARKER, ctx.marker);
  }
}

type AttrCheck = (value: unknown) => boolean;
const isBoolean: AttrCheck = (value) => typeof value === 'boolean';
const whole =
  (min: number, max: number): AttrCheck =>
  (value) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const CELL: Record<string, AttrCheck> = {
  colspan: whole(1, 50),
  rowspan: whole(1, 50),
  colwidth: (value) =>
    value === null || (Array.isArray(value) && value.length <= 50 && value.every(whole(0, 10_000))),
  align: (value) => value === null || value === 'left' || value === 'center' || value === 'right',
};

/**
 * The nodes ProseMirror may wrap pasted content in from a slice marker's
 * context, with the attributes each may set: containers only, never a text
 * block or a leaf (an image's address, a code block's language).
 */
const SLICE_WRAPPERS: Record<string, Record<string, AttrCheck>> = {
  blockquote: {},
  callout: {
    type: (value) => typeof value === 'string' && CALLOUT_TYPE.test(value),
    title: (value) => typeof value === 'string' && value.length <= 500,
    foldable: isBoolean,
    collapsed: isBoolean,
  },
  bulletList: { tight: isBoolean },
  orderedList: { start: whole(0, 999_999_999), tight: isBoolean },
  taskList: { tight: isBoolean },
  listItem: {},
  taskItem: { checked: isBoolean },
  table: {},
  tableRow: {},
  tableHeader: CELL,
  tableCell: CELL,
};

/**
 * A `data-pm-slice` value (`openStart openEnd [-wrappers] context`), rebuilt
 * from its parts with only allowed wrappers and attributes, or null when it
 * is malformed or names any other node. Any page can write one.
 */
function sliceMarker(raw: string | null): string | null {
  const match = /^(\d{1,2}) (\d{1,2})( -\d{1,2})? (\[.*\])$/s.exec(raw ?? '');
  if (!match) return null;
  let context: unknown;
  try {
    context = JSON.parse(match[4]!);
  } catch {
    return null;
  }
  if (!Array.isArray(context) || context.length % 2 !== 0 || context.length > 40) return null;
  const clean: unknown[] = [];
  for (let i = 0; i < context.length; i += 2) {
    const name: unknown = context[i];
    const attrs: unknown = context[i + 1];
    const allowed =
      typeof name === 'string' && Object.hasOwn(SLICE_WRAPPERS, name) ? SLICE_WRAPPERS[name] : null;
    if (!allowed) return null;
    if (attrs === null || attrs === undefined) {
      clean.push(name, null);
      continue;
    }
    if (typeof attrs !== 'object' || Array.isArray(attrs)) return null;
    const kept: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(attrs as Record<string, unknown>)) {
      if (Object.hasOwn(allowed, key) && allowed[key]!(value)) kept[key] = value;
    }
    clean.push(name, kept);
  }
  return `${match[1]} ${match[2]}${match[3] ?? ''} ${JSON.stringify(clean)}`;
}
