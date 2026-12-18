/**
 * Pinned metadata (T62 item 4): which of a note's details show under its title, and which in the
 * status bar along the bottom of the note. Synced per-user settings, as the sidebar's layout is,
 * so the choice follows the person to every device:
 *
 * - `metadata.underTitle`: the fields shown under the title (none unset). Any field, Tags with
 *   its + included.
 * - `metadata.statusBar`: the fields in the status bar (Words, Characters and Reading Time
 *   unset). Read-only fields only: Tags are edited, so never there.
 *
 * Each list is stored in the fields' own order (`METADATA_FIELDS`), so a field turned on takes
 * its place rather than going last. A plugin's note fields (PEN-389, Token Count's `tokens`) come
 * after the app's own, in the plugins' order, and show only while their plugin is on: their ids
 * stay stored while it's off. Ids this build does not know are skipped.
 */

/** The fields, in the order they show wherever they are pinned. */
export const METADATA_FIELDS = [
  'notebook',
  'folder',
  'created',
  'edited',
  'tags',
  'description',
  'words',
  'characters',
  'reading',
] as const;
/** One of the app's own fields. */
export type OwnMetadataField = (typeof METADATA_FIELDS)[number];
/** A field: the app's own, or a plugin's note field by its id (`tokens`). */
export type MetadataField = string;

/** Whether `id` is one of the app's own fields, which a plugin's note field may not take. */
export const isOwnMetadataField = (id: string): id is OwnMetadataField =>
  (METADATA_FIELDS as readonly string[]).includes(id);

/** Each field's name, as the Metadata tab and Settings say it. */
export const METADATA_FIELD_NAMES: Readonly<Record<OwnMetadataField, string>> = {
  notebook: 'Notebook',
  folder: 'Folder',
  created: 'Created',
  edited: 'Edited',
  tags: 'Tags',
  description: 'Description',
  words: 'Words',
  characters: 'Characters',
  reading: 'Reading Time',
};

/**
 * The fields the status bar may show: every field but Tags, which is edited, and the Description
 * (PEN-161), a sentence or two, which shows under the title only.
 */
export const STATUS_BAR_FIELDS: readonly OwnMetadataField[] = METADATA_FIELDS.filter(
  (field) => field !== 'tags' && field !== 'description',
);

export const UNDER_TITLE_SETTING = 'metadata.underTitle';
export const STATUS_BAR_SETTING = 'metadata.statusBar';

/** The status bar unset: the counts it has always shown. */
const STATUS_BAR_DEFAULT: readonly OwnMetadataField[] = ['words', 'characters', 'reading'];

/** Why `value` cannot be stored as the metadata setting `key`, or null when it can. */
export function noteMetadataProblem(key: string, value: unknown): string | null {
  if (value === null) return null;
  if (key !== UNDER_TITLE_SETTING && key !== STATUS_BAR_SETTING)
    return `${key} is not a metadata setting`;
  if (!Array.isArray(value) || value.length > 20) return `${key} must be a list of fields`;
  const seen = new Set<string>();
  for (const id of value as unknown[]) {
    if (typeof id !== 'string' || !/^[A-Za-z]{1,40}$/.test(id)) return `${key} must hold field ids`;
    if (seen.has(id)) return `${key} repeats ${id}`;
    if (key === STATUS_BAR_SETTING && id === 'tags') return `${key} cannot hold tags`;
    if (key === STATUS_BAR_SETTING && id === 'description')
      return `${key} cannot hold the description`;
    seen.add(id);
  }
  return null;
}

function fieldsOf(
  settings: Readonly<Record<string, unknown>>,
  key: string,
  fallback: readonly MetadataField[],
  allowed: readonly MetadataField[],
): readonly MetadataField[] {
  const value = settings[key];
  if (!Array.isArray(value) || noteMetadataProblem(key, value) !== null) return fallback;
  return allowed.filter((field) => (value as unknown[]).includes(field));
}

/** The app's fields, then the plugins' note fields that are on (`plugins`), each once. */
const withPlugins = (own: readonly MetadataField[], plugins: readonly string[]) => [
  ...own,
  ...plugins.filter((id, i) => !isOwnMetadataField(id) && plugins.indexOf(id) === i),
];

/** The fields shown under a note's title, in order; `plugins` are the plugins' fields on now. */
export function underTitleFieldsOf(
  settings: Readonly<Record<string, unknown>>,
  plugins: readonly string[] = [],
): readonly MetadataField[] {
  return fieldsOf(settings, UNDER_TITLE_SETTING, [], withPlugins(METADATA_FIELDS, plugins));
}

/** The fields in the status bar, in order; `plugins` are the plugins' fields on now. */
export function statusBarFieldsOf(
  settings: Readonly<Record<string, unknown>>,
  plugins: readonly string[] = [],
): readonly MetadataField[] {
  return fieldsOf(
    settings,
    STATUS_BAR_SETTING,
    STATUS_BAR_DEFAULT,
    withPlugins(STATUS_BAR_FIELDS, plugins),
  );
}

/**
 * The stored list `stored` with `field` turned on or off, in the fields' own order (a stable
 * value). A plugin's field that's stored but off now (its plugin is off) is kept, last.
 */
export function withField(
  stored: readonly MetadataField[],
  field: MetadataField,
  on: boolean,
  plugins: readonly string[] = [],
): readonly MetadataField[] {
  const order = withPlugins(METADATA_FIELDS, plugins);
  const kept = stored.filter((each) => !order.includes(each) && each !== field);
  return [...order.filter((each) => (each === field ? on : stored.includes(each))), ...kept];
}

/** The list stored as `key` as it is, plugins' fields that are off now included. */
export function storedFieldsOf(
  settings: Readonly<Record<string, unknown>>,
  key: typeof UNDER_TITLE_SETTING | typeof STATUS_BAR_SETTING,
): readonly MetadataField[] {
  const value = settings[key];
  if (!Array.isArray(value) || noteMetadataProblem(key, value) !== null)
    return key === STATUS_BAR_SETTING ? STATUS_BAR_DEFAULT : [];
  return value as string[];
}
