/**
 * Guided New Base (PEN-274): the four steps' choices (Notes, Properties, Layout, Name) and the
 * base they make. The Mac's dialog and Android's sheet both ask these, and both make the base
 * here, so a base made on either is the same file.
 */
import type { PropertySchema, PropertyType } from '../properties';
import { type BaseDefinition, type BaseFilter, type BaseView, folderFilter } from './definition';
import type { BaseFile } from './expr';
import { sourceName } from './views';

/** Which notes the base shows: a folder's (and its folders'), a tag's, or every note. */
export type GuidedSource =
  | { readonly kind: 'folder'; readonly path: string }
  | { readonly kind: 'tag'; readonly tag: string }
  | { readonly kind: 'every' };

/** The first view's layout, as the file writes it. */
export type GuidedLayout = 'table' | 'kanban' | 'cards';

/** Where Cards' pictures come from: none, each note's first picture, or a property. */
export type GuidedPicture = 'none' | 'first' | { readonly property: string };

export interface GuidedChoice {
  readonly source: GuidedSource;
  /** The note properties shown after Name, in order. */
  readonly properties: readonly string[];
  readonly layout: GuidedLayout;
  /** A Board's lanes: a property's id, or `file.folder`. */
  readonly lanes?: string;
  readonly picture?: GuidedPicture;
}

/** The layouts the Layout step offers, with their words. */
export const GUIDED_LAYOUTS: readonly {
  readonly type: GuidedLayout;
  readonly label: string;
  readonly help: string;
}[] = [
  { type: 'table', label: 'Table', help: 'Rows and columns, sorted and summed.' },
  { type: 'kanban', label: 'Board', help: 'Cards in lanes, moved by drag.' },
  { type: 'cards', label: 'Cards', help: 'A gallery, with a picture each.' },
];

/** The Notes step's three ways, in order. */
export const GUIDED_SCOPES = [
  { kind: 'folder', label: 'In a Folder' },
  { kind: 'tag', label: 'With a Tag' },
  { kind: 'every', label: 'Every Note' },
] as const;

const bare = (tag: string) => tag.replace(/^#/, '');

/** The base's own filter for its notes; none for every note. */
function guidedFilter(source: GuidedSource): BaseFilter | undefined {
  if (source.kind === 'folder') return folderFilter(source.path);
  if (source.kind === 'tag') return { and: [`file.hasTag(${JSON.stringify(bare(source.tag))})`] };
  return undefined;
}

/** Whether a note is one the source shows, as the filter above reads it. */
function inGuidedSource(file: BaseFile, source: GuidedSource): boolean {
  if (source.kind === 'every') return true;
  if (source.kind === 'folder') {
    const folder = source.path.replace(/^\/+|\/+$/g, '');
    const own = file.folder.replace(/^\/+|\/+$/g, '');
    return folder === '' || own === folder || own.startsWith(`${folder}/`);
  }
  const wanted = bare(source.tag).toLowerCase();
  return file.tags.some((each) => {
    const tag = bare(each).toLowerCase();
    return tag === wanted || tag.startsWith(`${wanted}/`);
  });
}

/** The notes the source shows. */
export function guidedFiles(files: readonly BaseFile[], source: GuidedSource): BaseFile[] {
  return files.filter((file) => inGuidedSource(file, source));
}

/** How many notes each folder holds, its folders' included, by path. */
export function folderNoteCounts(files: readonly BaseFile[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const file of files) {
    const parts = file.folder.split('/').filter(Boolean);
    for (let at = 1; at <= parts.length; at++) {
      const path = parts.slice(0, at).join('/');
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  return counts;
}

/** Every tag the notes have, A to Z, with how many notes have it (its nested tags' included). */
export function guidedTags(files: readonly BaseFile[]): { tag: string; count: number }[] {
  const tags = new Map<string, string>();
  for (const file of files) {
    for (const each of file.tags) {
      const tag = bare(each);
      if (tag && !tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
    }
  }
  return [...tags.values()]
    .sort((a, b) => a.localeCompare(b))
    .map((tag) => ({
      tag,
      count: files.filter((file) => inGuidedSource(file, { kind: 'tag', tag })).length,
    }));
}

/** A property the notes have, as the Properties step lists it. */
export interface GuidedProperty {
  readonly id: string;
  readonly type: PropertyType;
  /** Its kind, as Properties says it: Select, Date, Number … */
  readonly kind: string;
  /** How many of the notes have a value for it. */
  readonly count: number;
}

/** The note properties the notes have a value for: the most used first, then A to Z. */
export function guidedProperties(
  files: readonly BaseFile[],
  schema: PropertySchema = {},
): GuidedProperty[] {
  const counts = new Map<string, number>();
  const types = new Map<string, PropertyType>();
  for (const file of files) {
    for (const [name, value] of Object.entries(file.properties)) {
      if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
      if (!types.has(name)) {
        const type = schema[name]?.type ?? file.propertyTypes?.[name];
        if (type) types.set(name, type);
        else types.set(name, typeOfValue(value));
      }
    }
  }
  return [...counts.entries()]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([id, count]) => {
      const type = types.get(id) ?? 'text';
      return { id, type, kind: sourceName({ id, label: id, source: 'note', type }), count };
    });
}

function typeOfValue(value: unknown): PropertyType {
  if (typeof value === 'boolean') return 'checkbox';
  if (typeof value === 'number') return 'number';
  if (Array.isArray(value)) return 'list';
  return 'text';
}

/** A Board's lane choices: each Select among the properties, then Folder. */
export function laneChoices(
  properties: readonly GuidedProperty[],
): { readonly id: string; readonly label: string }[] {
  return [
    ...properties.filter((each) => each.type === 'select').map(({ id }) => ({ id, label: id })),
    { id: 'file.folder', label: 'Folder' },
  ];
}

/** The lanes a choice makes, in the Select's options' order: what Lanes From shows beside it. */
export function laneValues(
  files: readonly BaseFile[],
  lanes: string,
  schema: PropertySchema = {},
): string[] {
  const seen = new Set<string>();
  for (const file of files) {
    const text =
      lanes === 'file.folder' ? folderName(file.folder) : valueText(file.properties[lanes]);
    if (text !== '') seen.add(text);
  }
  const order = (schema[lanes]?.options ?? []).map((option) => option.value);
  return [...seen].sort((a, b) => {
    const x = order.indexOf(a);
    const y = order.indexOf(b);
    if (x >= 0 && y >= 0) return x - y;
    if (x >= 0 || y >= 0) return x >= 0 ? -1 : 1;
    return a.localeCompare(b);
  });
}

function valueText(value: unknown): string {
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join(', ');
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return `${value}`;
  return '';
}

const folderName = (path: string) =>
  path === '' ? 'Top Level' : path.slice(path.lastIndexOf('/') + 1);

/** Names a picture property might have, so Cards start with one. */
const PICTURE_NAMES = ['cover', 'image', 'picture', 'photo', 'thumbnail', 'banner'];

/** Where Cards' pictures start from: a picture-named property, else the notes' own pictures. */
export function defaultPicture(
  files: readonly BaseFile[],
  properties: readonly GuidedProperty[],
): GuidedPicture {
  const named = properties.find((each) => PICTURE_NAMES.includes(each.id.toLowerCase()));
  if (named) return { property: named.id };
  return files.some((file) => file.picture) ? 'first' : 'none';
}

/** The name the Name step starts with: the folder's or tag's own name, or All Notes. */
export function guidedName(source: GuidedSource): string {
  if (source.kind === 'every') return 'All Notes';
  const whole = source.kind === 'folder' ? source.path : bare(source.tag);
  const last = whole.slice(whole.lastIndexOf('/') + 1).trim();
  if (last === '') return 'All Notes';
  return last.charAt(0).toUpperCase() + last.slice(1);
}

/** What the Name step's summary says the notes are. */
export function guidedSourceWords(source: GuidedSource, count: number): string {
  const notes = `${count} ${count === 1 ? 'note' : 'notes'}`;
  if (source.kind === 'folder') return `In ${source.path} (${notes})`;
  if (source.kind === 'tag') return `With #${bare(source.tag)} (${notes})`;
  return `Every note (${notes})`;
}

/** What the summary says the first view is. */
export function guidedLayoutWords(choice: GuidedChoice): string {
  if (choice.layout === 'kanban') {
    const lanes = choice.lanes ?? 'file.folder';
    return `Board, lanes from ${lanes === 'file.folder' ? 'Folder' : lanes}`;
  }
  if (choice.layout === 'cards') {
    const picture = choice.picture ?? 'none';
    const from =
      picture === 'none'
        ? 'no picture'
        : picture === 'first'
          ? 'each note’s first picture'
          : `pictures from ${picture.property}`;
    return `Cards, ${from}`;
  }
  return 'Table';
}

/** The base the choices make: its filter, and one view of the chosen layout and columns. */
export function guidedBase(choice: GuidedChoice, viewId: string): BaseDefinition {
  const filters = guidedFilter(choice.source);
  const layout = GUIDED_LAYOUTS.find((each) => each.type === choice.layout) ?? GUIDED_LAYOUTS[0]!;
  const order = ['file.name', ...choice.properties.filter((id) => id !== 'file.name')];
  let view: BaseView = { id: viewId, type: layout.type, name: layout.label, order };
  if (layout.type === 'kanban') {
    view = { ...view, groupBy: { property: choice.lanes ?? 'file.folder', direction: 'ASC' } };
  }
  if (layout.type === 'cards') {
    const picture = choice.picture ?? 'none';
    if (picture === 'first') view = { ...view, settings: { penmossImage: 'first-picture' } };
    else if (picture !== 'none') view = { ...view, settings: { image: picture.property } };
  }
  return {
    ...(filters !== undefined ? { filters } : {}),
    formulas: {},
    properties: {},
    summaries: {},
    views: [view],
  };
}

/** A source as JSON gives it (an engine page's call), or null when it is not one. */
export function parseGuidedSource(value: unknown): GuidedSource | null {
  if (typeof value !== 'object' || value === null) return null;
  const json = value as Record<string, unknown>;
  if (json['kind'] === 'every') return { kind: 'every' };
  if (json['kind'] === 'folder' && typeof json['path'] === 'string') {
    return { kind: 'folder', path: json['path'] };
  }
  if (json['kind'] === 'tag' && typeof json['tag'] === 'string' && bare(json['tag']) !== '') {
    return { kind: 'tag', tag: bare(json['tag']) };
  }
  return null;
}

/** A choice as JSON gives it, or null when it is not one. */
export function parseGuidedChoice(value: unknown): GuidedChoice | null {
  if (typeof value !== 'object' || value === null) return null;
  const json = value as Record<string, unknown>;
  const source = parseGuidedSource(json['source']);
  const properties = json['properties'];
  const layout = GUIDED_LAYOUTS.find((each) => each.type === json['layout'])?.type;
  if (!source || !layout || !Array.isArray(properties)) return null;
  if (!properties.every((each): each is string => typeof each === 'string')) return null;
  const lanes = typeof json['lanes'] === 'string' ? json['lanes'] : undefined;
  const raw = json['picture'];
  const picture: GuidedPicture | undefined =
    raw === 'none' || raw === 'first'
      ? raw
      : typeof raw === 'object' &&
          raw !== null &&
          typeof (raw as { property?: unknown }).property === 'string'
        ? { property: (raw as { property: string }).property }
        : undefined;
  return {
    source,
    properties,
    layout,
    ...(lanes !== undefined ? { lanes } : {}),
    ...(picture !== undefined ? { picture } : {}),
  };
}

/**
 * What the steps show for a source, in one answer, for a client that doesn't run the engine
 * (Android's sheet): the steps' words (the scopes and layouts), every folder with its notes,
 * every tag, and for the source its notes, their properties, a Board's lane choices with the
 * lanes each makes, Cards' first picture source and the name the Name step starts with. With
 * `choice`, the Name step's summary words too.
 */
export function guidedFacts(
  files: readonly BaseFile[],
  folders: readonly string[],
  schema: PropertySchema,
  source: GuidedSource,
  choice?: GuidedChoice,
) {
  const counts = folderNoteCounts(files);
  const matched = guidedFiles(files, source);
  const properties = guidedProperties(matched, schema);
  const picture = defaultPicture(matched, properties);
  return {
    scopes: GUIDED_SCOPES,
    layouts: GUIDED_LAYOUTS,
    total: files.length,
    folders: [...folders]
      .sort((a, b) => a.localeCompare(b))
      .map((path) => ({ path, count: counts.get(path) ?? 0 })),
    tags: guidedTags(files),
    count: matched.length,
    properties,
    lanes: laneChoices(properties).map((each) => ({
      ...each,
      values: laneValues(matched, each.id, schema),
    })),
    picture: typeof picture === 'string' ? picture : { property: picture.property },
    name: guidedName(source),
    sourceWords: guidedSourceWords(source, matched.length),
    ...(choice ? { layoutWords: guidedLayoutWords(choice) } : {}),
  };
}
