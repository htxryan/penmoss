/**
 * The Board's and Cards' settings and shapes (PEN-270), kept in the view as Obsidian keeps them
 * (`groupBy`, `groupOrder`, `image`, `imageFit`, `imageAspectRatio`, `cardSize`) or, where
 * Obsidian has no key, as Penmoss's own (`penmossLaneWidth`, `penmossNoneLane`, `penmossImage`).
 */
import type { PropertyOption, PropertyValue } from '../properties';
import type { BaseView } from './definition';
import { type Value, isList, toText, typeOf } from './expr/values';
import type { QueryResult } from './query';
import { noteProperty } from './views';

type QueryGroup = NonNullable<QueryResult['groups']>[number];
type QueryRow = QueryResult['rows'][number];

/** One lane of a Board: the value its cards share (null: none), and its cards. */
export interface Lane {
  readonly key: Value;
  readonly label: string;
  readonly rows: readonly QueryRow[];
}

/** What moving a card to another lane does: sets a property, moves the note, or nothing. */
export type LaneKind = 'property' | 'folder' | 'fixed';

export function laneKind(property: string): LaneKind {
  if (property === 'file.folder') return 'folder';
  return noteProperty(property) === null ? 'fixed' : 'property';
}

const sameKey = (a: Value, b: Value) =>
  a === b || (a !== null && b !== null && toText(a) === toText(b));

/**
 * The Board's lanes: the grouping's groups in its order, each of a Select's options as a lane
 * even with no cards (in the options' order), then the None lane unless the view hides it.
 */
export function boardLanes(
  result: QueryResult,
  view: BaseView,
  options: readonly PropertyOption[] = [],
): Lane[] {
  const groups: readonly QueryGroup[] = result.groups ?? [];
  const lane = (group: QueryGroup): Lane => ({
    key: group.key,
    label: group.label,
    rows: group.rows,
  });
  let lanes: Lane[];
  if (view.groupOrder !== undefined) {
    lanes = groups.map(lane);
  } else {
    const fromOptions: Lane[] = options.map((option) => {
      const group = groups.find((each) => sameKey(each.key, option.value));
      return group ? lane(group) : { key: option.value, label: option.value, rows: [] };
    });
    const rest = groups
      .filter((group) => group.key !== null)
      .filter((group) => !options.some((option) => sameKey(group.key, option.value)))
      .map(lane);
    const none = groups.find((group) => group.key === null);
    lanes = [...fromOptions, ...rest, none ? lane(none) : { key: null, label: '', rows: [] }];
  }
  return showsNoneLane(view) ? lanes : lanes.filter((each) => each.key !== null);
}

/** A lane's value as the property's value a card moved there takes. */
export function laneValue(key: Value): PropertyValue | null {
  if (key === null) return null;
  if (typeof key === 'string' || typeof key === 'number' || typeof key === 'boolean') return key;
  if (isList(key) && key.every((each) => typeOf(each) === 'string')) return [...key] as string[];
  return toText(key);
}

export const LANE_WIDTHS = { narrow: 220, medium: 272, wide: 340 } as const;
export type LaneWidth = keyof typeof LANE_WIDTHS;

export function laneWidthOf(view: BaseView): LaneWidth {
  const value = view.settings?.['penmossLaneWidth'];
  return value === 'narrow' || value === 'wide' ? value : 'medium';
}

export function showsNoneLane(view: BaseView): boolean {
  return view.settings?.['penmossNoneLane'] !== false;
}

/** Card widths, as Obsidian's `cardSize` gives them in pixels. */
export const CARD_SIZES = { small: 160, medium: 200, large: 260 } as const;
export type CardSize = keyof typeof CARD_SIZES;

export function cardSizeOf(view: BaseView): CardSize {
  const value = view.settings?.['cardSize'];
  if (typeof value !== 'number') return 'medium';
  if (value <= 180) return 'small';
  return value >= 230 ? 'large' : 'medium';
}

/** A picture's shape, as Obsidian's `imageAspectRatio` (its height over its width). */
export const PICTURE_SHAPES = { portrait: 1.5, square: 1, landscape: 0.67 } as const;
export type PictureShape = keyof typeof PICTURE_SHAPES;

export function pictureShapeOf(view: BaseView): PictureShape {
  const value = view.settings?.['imageAspectRatio'];
  if (typeof value !== 'number') return 'portrait';
  if (value >= 1.25) return 'portrait';
  return value <= 0.8 ? 'landscape' : 'square';
}

export type PictureFit = 'cover' | 'contain';

export function pictureFitOf(view: BaseView): PictureFit {
  return view.settings?.['imageFit'] === 'contain' ? 'contain' : 'cover';
}

/** Where a card's picture comes from: none, the note's first picture, or a property. */
export type PictureSource = { kind: 'none' } | { kind: 'first' } | { kind: 'property'; id: string };

export function pictureSourceOf(view: BaseView): PictureSource {
  if (view.settings?.['penmossImage'] === 'first-picture') return { kind: 'first' };
  const image = view.settings?.['image'];
  return typeof image === 'string' && image !== ''
    ? { kind: 'property', id: image }
    : { kind: 'none' };
}

/** A card's picture: an attachment or web address to show, or a colour to fill it with. */
export type Picture = { kind: 'image'; src: string } | { kind: 'colour'; colour: string };

const COLOUR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([^)]*\))$/i;
const NAMED = /^[a-z]{3,20}$/i;

/** A CSS colour name (`teal`), as the page's own CSS knows them; none where there's no CSS. */
function isNamedColour(text: string): boolean {
  const css = (globalThis as { CSS?: { supports(property: string, value: string): boolean } }).CSS;
  return css?.supports('color', text) ?? false;
}

/** What a card shows for its picture, or null for none. */
export function pictureOf(row: QueryRow, source: PictureSource): Picture | null {
  let raw: unknown;
  if (source.kind === 'first') raw = row.file.picture;
  else if (source.kind === 'property') {
    const name = noteProperty(source.id);
    raw = row.values[source.id] ?? (name !== null ? row.file.properties[name] : undefined);
  }
  if (raw === null || raw === undefined) return null;
  const text = (
    isList(raw as Value) ? toText((raw as readonly Value[])[0] ?? null) : toText(raw as Value)
  )
    .trim()
    // A wikilink to a picture: [[cover.png]] or ![[cover.png]].
    .replace(/^!?\[\[([^\]|]+)(\|[^\]]*)?\]\]$/, '$1');
  if (text === '') return null;
  if (COLOUR.test(text)) return { kind: 'colour', colour: text };
  if (NAMED.test(text) && isNamedColour(text)) {
    return { kind: 'colour', colour: text };
  }
  return { kind: 'image', src: text };
}

/**
 * A List's markers (PEN-376), as Obsidian 1.10's List view offers them: bullets, numbers or none.
 * Written as `markers`; absent is bullets.
 */
export const LIST_MARKERS = ['bullet', 'number', 'none'] as const;
export type ListMarkers = (typeof LIST_MARKERS)[number];

export function listMarkersOf(view: BaseView): ListMarkers {
  const value = view.settings?.['markers'];
  return value === 'number' || value === 'none' ? value : 'bullet';
}

/** Whether a List shows the properties after the first as indented lines (`indentProperties`). */
export function indentsProperties(view: BaseView): boolean {
  return view.settings?.['indentProperties'] === true;
}

/** What joins a List item's properties on its line when they aren't indented; a comma by default. */
export const DEFAULT_LIST_SEPARATOR = ', ';

export function listSeparatorOf(view: BaseView): string {
  const value = view.settings?.['separator'];
  return typeof value === 'string' && value.length <= 8 ? value : DEFAULT_LIST_SEPARATOR;
}

/**
 * A List item's parts: its line is the view's first property (the note's name unless the order
 * puts another first), and the rest follow it, on the line or indented.
 */
export function listFields(view: BaseView): { readonly first: string; readonly rest: string[] } {
  const order = view.order?.length ? view.order : ['file.name'];
  return { first: order[0]!, rest: order.slice(1) };
}
