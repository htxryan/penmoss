/**
 * Note templates (PEN-363): any note in a notebook's Templates folder is a template, and its text
 * is filled in when a note is made from it or it is inserted into one. Obsidian core Templates'
 * placeholders are here: `{{title}}`, `{{date}}`, `{{time}}` and their formatted forms
 * (`{{date:dddd D MMMM}}`, moment's tokens), plus the Daily Notes ones (`{{longDate}}`,
 * `{{weekday}}`, `{{week}}`, `{{year}}`, `{{month}}`). Anything else stays as typed, so the
 * Templater plugin's own (`{{cursor}}`, `{{prompt:…}}`, `{{date+7d}}`) pass through to it.
 *
 * Unlike Daily Notes' templates (A4), these are filled at the moment of use, in the notebook's
 * time zone: two devices never need to build the same bytes.
 */
import { isoWeek, isoWeekday, longDate, todayIn, type PlainDate } from './periodic';

/** The notebook's Templates folder (PEN-363): a folder id, kept with `template.*` (A827). */
export const TEMPLATE_FOLDER_SETTING = 'template.folder';

/**
 * Folder templates (PEN-363): `template.for.<folderId>` names the template (a note id) a new note
 * in that folder, or a folder inside it, starts from; the nearest folder's wins. Settings →
 * Templates lists them as a table; they are the notebook's own, as its other settings (A827).
 */
const FOLDER_TEMPLATE_PREFIX = 'template.for.';

/** The setting that names the folder `folderId`'s template. */
export const folderTemplateSetting = (folderId: string): string =>
  `${FOLDER_TEMPLATE_PREFIX}${folderId}`;

/** One row of the Folder Templates table: a folder and the template its new notes start from. */
export interface FolderTemplate {
  readonly folderId: string;
  readonly templateId: string;
}

/** The notebook's folder templates, in the order their keys sort. */
export function folderTemplatesOf(settings: Readonly<Record<string, unknown>>): FolderTemplate[] {
  return Object.keys(settings)
    .filter((key) => key.startsWith(FOLDER_TEMPLATE_PREFIX))
    .sort()
    .flatMap((key) => {
      const templateId = settings[key];
      const folderId = key.slice(FOLDER_TEMPLATE_PREFIX.length);
      return typeof templateId === 'string' && templateId && folderId
        ? [{ folderId, templateId }]
        : [];
    });
}

/**
 * The template a new note in `folderId` starts from: that folder's, else the nearest folder's
 * above it; null when none has one (or at the top level).
 */
export function folderTemplateIdFor(
  settings: Readonly<Record<string, unknown>>,
  folderId: string | null,
  folders: readonly TemplateFolder[],
): string | null {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const seen = new Set<string>();
  for (let at = folderId; at && !seen.has(at); at = byId.get(at)?.parentId ?? null) {
    seen.add(at);
    const templateId = settings[folderTemplateSetting(at)];
    if (typeof templateId === 'string' && templateId) return templateId;
  }
  return null;
}

/** The moment a template is filled at: a calendar date and a wall-clock time, in a time zone. */
export interface TemplateClock {
  readonly date: PlainDate;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

/** The date and time at `now` in an IANA time zone. */
export function clockIn(timeZone: string, now: Date = new Date()): TemplateClock {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  return {
    date: todayIn(timeZone, now),
    hour: part('hour') % 24,
    minute: part('minute'),
    second: part('second'),
  };
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const pad = (value: number, width = 2) => String(value).padStart(width, '0');

function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
}

/** moment's tokens Obsidian templates use, longest first so `MMMM` wins over `MM`. */
const TOKENS: ReadonlyArray<readonly [string, (clock: TemplateClock) => string]> = [
  ['YYYY', ({ date }) => pad(date.year, 4)],
  ['MMMM', ({ date }) => MONTHS[date.month - 1]!],
  ['dddd', ({ date }) => WEEKDAYS[isoWeekday(date) - 1]!],
  ['MMM', ({ date }) => MONTHS[date.month - 1]!.slice(0, 3)],
  ['ddd', ({ date }) => WEEKDAYS[isoWeekday(date) - 1]!.slice(0, 3)],
  ['YY', ({ date }) => pad(date.year % 100)],
  ['MM', ({ date }) => pad(date.month)],
  ['DD', ({ date }) => pad(date.day)],
  ['Do', ({ date }) => ordinal(date.day)],
  ['HH', ({ hour }) => pad(hour)],
  ['hh', ({ hour }) => pad(hour % 12 || 12)],
  ['mm', ({ minute }) => pad(minute)],
  ['ss', ({ second }) => pad(second)],
  ['WW', ({ date }) => pad(isoWeek(date).week)],
  ['ww', ({ date }) => pad(isoWeek(date).week)],
  ['GGGG', ({ date }) => pad(isoWeek(date).year, 4)],
  ['M', ({ date }) => String(date.month)],
  ['D', ({ date }) => String(date.day)],
  ['H', ({ hour }) => String(hour)],
  ['h', ({ hour }) => String(hour % 12 || 12)],
  ['m', ({ minute }) => String(minute)],
  ['s', ({ second }) => String(second)],
  ['W', ({ date }) => String(isoWeek(date).week)],
  ['w', ({ date }) => String(isoWeek(date).week)],
  ['A', ({ hour }) => (hour < 12 ? 'AM' : 'PM')],
  ['a', ({ hour }) => (hour < 12 ? 'am' : 'pm')],
];

/**
 * A date and time written in moment's format (`YYYY-MM-DD`, `dddd D MMMM`, `h:mm A`), as
 * Obsidian's templates write them. `[text]` is kept as typed; letters that are no token stay.
 */
export function formatMoment(format: string, clock: TemplateClock): string {
  let out = '';
  for (let at = 0; at < format.length;) {
    if (format[at] === '[') {
      const end = format.indexOf(']', at + 1);
      if (end > at) {
        out += format.slice(at + 1, end);
        at = end + 1;
        continue;
      }
    }
    const token = TOKENS.find(([name]) => format.startsWith(name, at));
    if (token) {
      out += token[1](clock);
      at += token[0].length;
    } else {
      out += format[at];
      at += 1;
    }
  }
  return out;
}

export const DEFAULT_DATE_FORMAT = 'YYYY-MM-DD';
const DEFAULT_TIME_FORMAT = 'HH:mm';

/** What a template is filled with: the moment, and the note's title. */
export interface TemplateContext {
  readonly clock: TemplateClock;
  readonly title: string;
}

/** `{{name}}` or `{{name:format}}`; other shapes (`{{date+7d}}`) are no placeholder of core's. */
const PLACEHOLDER = /\{\{\s*([A-Za-z]+)\s*(?::([^{}\n]*))?\}\}/g;

/** The value of one of core's placeholders, or null when it is not one. */
function valueOf(
  name: string,
  format: string | undefined,
  context: TemplateContext,
): string | null {
  const { clock, title } = context;
  const { date } = clock;
  switch (name) {
    case 'title':
      return format === undefined ? title : null;
    case 'date':
      return formatMoment(format?.trim() || DEFAULT_DATE_FORMAT, clock);
    case 'time':
      return formatMoment(format?.trim() || DEFAULT_TIME_FORMAT, clock);
    case 'longDate':
      return format === undefined ? longDate(date) : null;
    case 'weekday':
      return format === undefined ? WEEKDAYS[isoWeekday(date) - 1]! : null;
    case 'week':
      return format === undefined ? isoWeek(date).toString() : null;
    case 'year':
      return format === undefined ? String(date.year) : null;
    case 'month':
      return format === undefined ? pad(date.month) : null;
    default:
      return null;
  }
}

/** A template's text with core's placeholders filled; anything else stays as typed. */
export function fillNoteTemplate(text: string, context: TemplateContext): string {
  return text.replace(PLACEHOLDER, (whole, name: string, format: string | undefined) => {
    return valueOf(name, format, context) ?? whole;
  });
}

/** Whether `text` holds any `{{…}}`, filled by core or by a plugin. */
export const hasPlaceholder = (text: string): boolean => /\{\{[^{}\n]*\}\}/.test(text);

/**
 * The title a note made from a template takes (PEN-363): the template's title filled in when it
 * holds a placeholder ("Meeting {{date}}"), else none, so the new note starts Untitled with its
 * title to type, as New Note does.
 */
export function newNoteTitle(templateTitle: string, context: TemplateContext): string {
  if (!hasPlaceholder(templateTitle)) return '';
  return fillNoteTemplate(templateTitle, { ...context, title: '' })
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

/** A template as a picker shows it and the apps fill it. */
export interface TemplateEntry {
  readonly id: string;
  readonly title: string;
  /** Its folder below the Templates folder (`Work/Meetings`), empty at the top. */
  readonly folder: string;
}

/** Templates in order: those at the top first, then by folder, then by title, ignoring case. */
export function sortTemplates<T extends TemplateEntry>(templates: readonly T[]): T[] {
  const key = (text: string) => text.toLocaleLowerCase('en');
  return [...templates].sort(
    (a, b) =>
      Number(a.folder !== '') - Number(b.folder !== '') ||
      key(a.folder).localeCompare(key(b.folder)) ||
      key(a.title).localeCompare(key(b.title)),
  );
}

/** Templates whose title or folder holds every word typed (the picker's filter). */
export function filterTemplates<T extends TemplateEntry>(
  templates: readonly T[],
  query: string,
): T[] {
  const words = query.toLocaleLowerCase('en').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...templates];
  return templates.filter((template) => {
    const text = `${template.title} ${template.folder}`.toLocaleLowerCase('en');
    return words.every((word) => text.includes(word));
  });
}

/**
 * The template a template list names (`create_note`'s `template`, `penmoss new --template`): by
 * id, then by title ignoring case. Null when none or more than one has that title.
 */
export function findTemplate<T extends TemplateEntry>(
  templates: readonly T[],
  name: string,
): T | null {
  const byId = templates.find((template) => template.id === name);
  if (byId) return byId;
  const wanted = name.trim().toLocaleLowerCase('en');
  const byTitle = templates.filter(
    (template) => template.title.trim().toLocaleLowerCase('en') === wanted,
  );
  return byTitle.length === 1 ? byTitle[0]! : null;
}

/** A folder as the workspace keeps it (`FolderRecord`'s parts a template list needs). */
export interface TemplateFolder {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
}

/** A note's place, as the workspace registry keeps it. */
export interface TemplatePlace {
  readonly id: string;
  readonly folderId: string | null;
}

/** A folder's path from the top (`Work/Meetings`), or null when it isn't there. */
export function folderPathOf(folderId: string, folders: readonly TemplateFolder[]): string | null {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const names: string[] = [];
  const seen = new Set<string>();
  for (let at = byId.get(folderId); at; at = at.parentId ? byId.get(at.parentId) : undefined) {
    if (seen.has(at.id)) return null;
    seen.add(at.id);
    names.unshift(at.name);
  }
  return names.length > 0 ? names.join('/') : null;
}

/**
 * Every template in the Templates folder and its subfolders, sorted: each note there that
 * `titleOf` knows (a note, not a base or a plugin's item, and not in Trash).
 */
export function templatesIn(
  folderId: string,
  folders: readonly TemplateFolder[],
  notes: readonly TemplatePlace[],
  titleOf: (noteId: string) => string | null,
): TemplateEntry[] {
  const children = new Map<string, TemplateFolder[]>();
  for (const folder of folders) {
    if (!folder.parentId) continue;
    const list = children.get(folder.parentId) ?? [];
    list.push(folder);
    children.set(folder.parentId, list);
  }
  // Each folder under the Templates folder, with its path below it.
  const below = new Map<string, string>([[folderId, '']]);
  const queue = [folderId];
  while (queue.length > 0) {
    const at = queue.shift()!;
    for (const child of children.get(at) ?? []) {
      if (below.has(child.id)) continue;
      const parent = below.get(at)!;
      below.set(child.id, parent ? `${parent}/${child.name}` : child.name);
      queue.push(child.id);
    }
  }
  const out: TemplateEntry[] = [];
  for (const note of notes) {
    if (note.folderId === null || !below.has(note.folderId)) continue;
    const title = titleOf(note.id);
    if (title === null) continue;
    out.push({ id: note.id, title, folder: below.get(note.folderId)! });
  }
  return sortTemplates(out);
}
