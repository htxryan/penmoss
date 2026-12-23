/**
 * Bringing an Obsidian vault into Penmoss (PEN-208, A-series P9 and P10 of the plan): the vault's
 * folders, notes, pictures, files and bases (PEN-273) as a plan of folders, notes, bases and
 * attachments in a new folder named after the vault, and `.obsidian/types.json` as the notebook's
 * property schema. Model's `obsidianBundle` builds the notes from the plan, and the Mac and
 * the CLI take the bundle in as Copy to Notebook does.
 *
 * Pure: no file system and no Yjs. The caller lists the vault (`VaultEntry`) and reads a file's
 * bytes when asked, so the same fixture vault checks the Mac's and the CLI's imports.
 *
 * A second run on the same vault is given the notes imported before (each remembers its vault
 * and path, `import/obsidian`), skips them, and links the new notes to them.
 */
import type { Node as PMNode } from 'prosemirror-model';
import { bestEffort } from '../best-effort';
import {
  filePath,
  isImageType,
  MAX_ATTACHMENT_BYTES,
  sha256Hex,
  sniffFileType,
} from '../attachments';
import { type BaseDefinition, type BaseFilter, uniqueViewName } from '../bases/definition';
import { type ExprNode, parseExpression } from '../bases/expr/parser';
import { isShownLayout } from '../bases/views';
import { parseBaseYaml } from '../bases/yaml';
import { walkDoc } from '../doc-json';
import { frontmatterKeys, readFrontmatterProperties, readNoteMeta } from '../frontmatter';
import { parseMarkdown } from '../markdown/parse';
import { parseWikiReference } from '../markdown/wikilink-syntax';
import {
  PROPERTY_LIMITS,
  RESERVED_PROPERTY_NAMES,
  propertyFromInput,
  propertyNameProblem,
  propertyType,
  propertyValueProblem,
  type Property,
  type PropertyType,
} from '../properties';
import { schema } from '../schema';
import { normaliseTag } from '../tags';
import { formatBytes } from '../ui-data/words';

/** The most markdown one note takes, on every path that writes a note (agents too). */
export const MAX_NOTE_MARKDOWN_BYTES = 256_000;

/** The `meta` attribute an imported note keeps its source in: `{vault, path}`, never rendered. */
export const OBSIDIAN_SOURCE = 'import/obsidian';

/** A file in the vault, as the caller lists it. */
export interface VaultEntry {
  /** Its path in the vault, `/` between folders, with no leading `/`. */
  readonly path: string;
  readonly size: number;
  /** When it was made (ms since 1970), for a note whose frontmatter has no `created`. */
  readonly created?: number;
}

export interface Vault {
  /** The vault's folder's name: the new folder's name, and what a second run matches. */
  readonly name: string;
  readonly entries: readonly VaultEntry[];
  /** A file's bytes, by its path in the vault. */
  read(path: string): Promise<Uint8Array>;
}

/** What an earlier run imported from this vault into the notebook. */
export interface ImportedBefore {
  /** Each note by its path in the vault, to its id. */
  readonly notes: ReadonlyMap<string, string>;
  /** Each folder by its path in the vault (`''`: the vault's own folder), to its id. */
  readonly folders: ReadonlyMap<string, string>;
}

/**
 * What an earlier run imported from a vault, from the notes in the notebook that came from it:
 * each one's path in the vault and the folder it is in now, and each folder's parent. The folder
 * a note is in stands for its path's folder, and the folders above it for the folders above that,
 * up to the vault's own (the first note found wins, where notes were moved since).
 */
export function importedBefore(
  sources: readonly {
    readonly id: string;
    readonly path: string;
    readonly folder: string | null;
  }[],
  parentOf: (folderId: string) => string | null,
): ImportedBefore {
  const notes = new Map<string, string>();
  const folders = new Map<string, string>();
  for (const source of sources) {
    const at = spelled(source.path);
    notes.set(at, source.id);
    let path = dirname(at);
    for (let folder = source.folder; folder !== null; folder = parentOf(folder)) {
      if (!folders.has(path)) folders.set(path, folder);
      if (path === '') break;
      path = dirname(path);
    }
  }
  return { notes, folders };
}

/** Why a file or field stayed behind, for the summary. */
type LeftOutReason =
  /** `.obsidian/`: Obsidian's settings and plugins. */
  | 'settings'
  /** `.trash/`: Obsidian's trash. */
  | 'trash'
  | 'canvas'
  /** A `.base` file Penmoss can't read (`detail`: why). */
  | 'base'
  /** A file over 50 MB. */
  | 'large'
  /** A note over 256 kB of markdown. */
  | 'long'
  /** A file no note shows or links. */
  | 'unused'
  /** A frontmatter field that is Penmoss's own or can't be a property's name (`detail`). */
  | 'field'
  /** A property whose value is too big (`detail`). */
  | 'property'
  /** A property past the 100 a note can have (`detail`). */
  | 'count'
  /** Frontmatter that isn't YAML: kept at the top of the note as a code block. */
  | 'frontmatter';

export interface LeftOut {
  readonly path: string;
  readonly reason: LeftOutReason;
  /** The field's or property's name, for `field` and `property`. */
  readonly detail?: string;
}

/** Why it stayed behind, in the words the Mac's summary and `penmoss import` show. */
export function leftOutWhy(item: LeftOut): string {
  const name = item.detail ?? '';
  switch (item.reason) {
    case 'settings':
      return 'Obsidian’s settings and plugins';
    case 'trash':
      return 'Obsidian’s trash';
    case 'canvas':
      return 'a canvas';
    case 'base':
      return name ? `a base Penmoss can’t read: ${name}` : 'a base Penmoss can’t read';
    case 'large':
      return `over ${formatBytes(MAX_ATTACHMENT_BYTES)}`;
    case 'long':
      return `a note over ${formatBytes(MAX_NOTE_MARKDOWN_BYTES)}`;
    case 'unused':
      return 'no note shows or links it';
    case 'field':
      return RESERVED_PROPERTY_NAMES.includes(name.toLowerCase())
        ? `“${name}” is one of Penmoss’s own fields`
        : `“${name}” can’t be a property’s name`;
    case 'property':
      return `its property “${name}” is over ${PROPERTY_LIMITS.value / 1024} kB`;
    case 'count':
      return `its property “${name}” is past the ${PROPERTY_LIMITS.count} a note can have`;
    case 'frontmatter':
      return 'its frontmatter isn’t YAML: kept as a code block at the top';
  }
}

/**
 * The types `.obsidian/types.json` gives that the notebook's schema doesn't have yet: the import
 * sets these, and leaves a type the notebook already gives (with its options) as it is.
 */
export function newPropertyTypes(
  plan: Pick<ObsidianPlan, 'schema'>,
  schema: Readonly<Record<string, unknown>>,
): [name: string, type: Exclude<PropertyType, 'other'>][] {
  return Object.entries(plan.schema).filter(([name]) => !Object.hasOwn(schema, name));
}

/** Layouts a plugin Penmoss ships on draws (A1927): Maps' `map`. */
const SHIPPED_LAYOUTS: readonly string[] = ['map'];

/** A base's views in the summary: `Table, Board`, and those kept but not shown. */
export function baseViewsText(base: PlannedBase): string {
  const shown = base.definition.views
    .filter((view) => !base.notShown.includes(view.name))
    .map((view) => view.name);
  const kept = base.notShown.length ? `${base.notShown.join(', ')} kept, not shown in Penmoss` : '';
  return [shown.join(', '), kept].filter(Boolean).join('; ');
}

/** What the Mac and `penmoss import` say of a folder with no notes in it. */
export function notAVault(name: string): string {
  return `“${name}” has no notes (.md files): is it an Obsidian vault?`;
}

/** A folder to make: its key, name and parent (a key here, an existing folder's id, or null). */
interface PlannedFolder {
  readonly key: string;
  readonly name: string;
  /** Another planned folder's key, an existing folder's id, or null: where the import goes. */
  readonly parent: string | null;
}

export interface PlannedNote {
  /** Its new id: links from other notes already point at it. */
  readonly id: string;
  /** Its path in the vault. */
  readonly path: string;
  /** A planned folder's key or an existing folder's id; null: where the import goes. */
  readonly folder: string | null;
  readonly title: string;
  /** When it was made (ms): its frontmatter's `created`, else the file's, else null (now). */
  readonly created: number | null;
  readonly body: PMNode;
  readonly tags: readonly string[];
  readonly properties: readonly Property[];
  readonly description: string | null;
}

/** A `.base` file as a base (PEN-273): its filters' and formulas' paths made the notebook's. */
export interface PlannedBase {
  readonly id: string;
  /** Its path in the vault. */
  readonly path: string;
  /** As a note's. */
  readonly folder: string | null;
  /** Its file's name without `.base`, as Obsidian shows it. */
  readonly title: string;
  readonly created: number | null;
  readonly definition: BaseDefinition;
  /** Its views Penmoss doesn't show (Obsidian's List and Map, a plugin's): kept, Not Shown. */
  readonly notShown: readonly string[];
}

export interface ObsidianPlan {
  readonly vault: string;
  /** New folders, parents first. */
  readonly folders: readonly PlannedFolder[];
  /** New notes, in the vault's order. */
  readonly notes: readonly PlannedNote[];
  /** New bases, in the vault's order. */
  readonly bases: readonly PlannedBase[];
  /** `.obsidian/types.json`'s types, for the notebook's schema where it has none for a name. */
  readonly schema: Readonly<Record<string, Exclude<PropertyType, 'other'>>>;
  /** Each file the notes show, by its path in the notebook (`attachments/<sha256>.<ext>`). */
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly leftOut: readonly LeftOut[];
  /** Notes imported before, so not again. */
  readonly skipped: number;
  /** Links to notes that weren't in the vault: they stay links to notes not made yet. */
  readonly unresolved: number;
}

export interface PlanOptions {
  /** A new note's id (a ULID where the notebook makes them). */
  readonly newId: () => string;
  readonly before?: ImportedBefore;
  /**
   * The vault's folder's path in the notebook, which a base's paths go under: an earlier run's
   * folder's, wherever it is now. Without it, a new folder at the top named after the vault.
   */
  readonly rootPath?: string;
  /** Called after each note is read: how many of how many. */
  readonly progress?: (done: number, total: number) => void;
}

/** Obsidian's own property types (`.obsidian/types.json`), as Penmoss's. */
const OBSIDIAN_TYPES: Readonly<Record<string, Exclude<PropertyType, 'other'>>> = {
  text: 'text',
  number: 'number',
  checkbox: 'checkbox',
  date: 'date',
  datetime: 'datetime',
  multitext: 'list',
  aliases: 'list',
  tags: 'list',
};

/** The folder key of a vault folder's path (`''` is the vault's own folder). */
const folderKey = (path: string) => `obsidian:${path}`;
const dirname = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const withoutMd = (path: string) => path.replace(/\.md$/i, '');
const extension = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? null;

/**
 * A name as people type it: `é` one letter. A disk may keep it as an `e` and an accent, which no
 * link in the vault says.
 */
const spelled = (path: string) => path.normalize('NFC');
/** Its `%20`s read, or as it is when a `%` encodes nothing (`100%`). */
const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** `a/b/../c` as `a/c`; null when it climbs out of the vault. */
function normalisePath(path: string): string | null {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

/**
 * Finds a link's file as Obsidian does: relative to the linking note's folder, then from the
 * vault's top, then the shortest path that ends with the link's text. Case doesn't matter.
 * Keys are the paths links name: a note's without `.md`, any other file's with its extension.
 */
class PathIndex {
  private readonly exact = new Map<string, string>();
  private readonly byName = new Map<string, string[]>();
  private readonly keys = new Map<string, string>();

  constructor(paths: Iterable<[key: string, path: string]>) {
    for (const [key, path] of paths) {
      const lower = spelled(key).toLowerCase();
      if (!this.exact.has(lower)) this.exact.set(lower, path);
      this.keys.set(path, lower);
      const name = basename(lower);
      this.byName.set(name, [...(this.byName.get(name) ?? []), path]);
    }
    for (const list of this.byName.values()) {
      list.sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1));
    }
  }

  find(target: string, from: string): string | null {
    const clean = spelled(target).trim().replace(/^\/+/, '');
    if (!clean) return null;
    const relative = normalisePath(`${dirname(spelled(from))}/${clean}`);
    if (relative !== null) {
      const found = this.exact.get(relative.toLowerCase());
      if (found) return found;
    }
    const top = normalisePath(clean);
    if (top === null) return null;
    const lower = top.toLowerCase();
    const found = this.exact.get(lower);
    if (found) return found;
    const candidates = this.byName.get(basename(lower)) ?? [];
    return (
      candidates.find((path) => {
        const key = this.keys.get(path)!;
        return key === lower || key.endsWith(`/${lower}`);
      }) ?? null
    );
  }
}

type DocJson = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocJson[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
};

/** A link or picture's address when it names a file in the vault: no scheme, no `#` alone. */
function localTarget(url: string): string | null {
  if (!url || url.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) {
    return null;
  }
  return decoded(url.split(/[?#]/)[0] ?? '');
}

/** `300` or `300x200`: Obsidian's size after `|` in a picture's embed. */
function embedSize(alias: string | null): { width: number | null; height: number | null } | null {
  const match = alias === null ? null : /^(\d+)(?:x(\d+))?$/.exec(alias.trim());
  if (!match) return null;
  return { width: Number(match[1]), height: match[2] ? Number(match[2]) : null };
}

interface StoredFile {
  readonly href: string;
  readonly image: boolean;
}

/** Turns Obsidian's frontmatter tags (a list or text, with or without `#`) into Penmoss's. */
function vaultTags(raw: readonly string[] | undefined): string[] {
  const out = new Set<string>();
  for (const item of raw ?? []) {
    for (const part of item.split(/[,\s]+/)) {
      const tag = normaliseTag(part);
      if (tag) out.add(tag);
    }
  }
  return [...out];
}

/** Reads `.obsidian/types.json`: each property's type Obsidian was told to use. */
function readTypes(text: string | null): Map<string, Exclude<PropertyType, 'other'>> {
  const out = new Map<string, Exclude<PropertyType, 'other'>>();
  if (!text) return out;
  bestEffort(() => {
    const parsed: unknown = JSON.parse(text);
    const types = (parsed as { types?: unknown } | null)?.types;
    if (!types || typeof types !== 'object') return;
    for (const [name, type] of Object.entries(types)) {
      const ours = typeof type === 'string' ? OBSIDIAN_TYPES[type] : undefined;
      if (ours) out.set(name, ours);
    }
  });
  return out;
}

/** A property as Obsidian's type for it says, when its value reads as another type. */
function typed(property: Property, type: Exclude<PropertyType, 'other'> | undefined): Property {
  if (!type) return property;
  const { value } = property;
  if (value === null) return type === 'text' ? property : { ...property, type };
  if (propertyType(value) === type || propertyType(value) === 'other') return property;
  const input = Array.isArray(value)
    ? value.map(String)
    : typeof value === 'object'
      ? null
      : String(value);
  if (input === null) return property;
  const converted = propertyFromInput(type, input);
  return converted === undefined ? property : { name: property.name, value: converted };
}

/**
 * A vault path as the notebook's: inside the vault's folder, at `root`. A folder's ends without
 * `/`; the start of a path (`startsWith`) keeps its own.
 */
function inNotebook(root: string, path: string, folder: boolean): string {
  const clean = path.replace(folder ? /^\/+|\/+$/g : /^\/+/g, '');
  return clean && clean !== '/' ? `${root}/${clean}` : root;
}

/** `file.folder` or `file.path`: the facts whose text is a path in the vault. */
const isPathFact = (node: ExprNode): boolean =>
  node.type === 'member' &&
  (node.name === 'folder' || node.name === 'path') &&
  node.object.type === 'name' &&
  node.object.name === 'file';

const isFolderFact = (node: ExprNode): boolean => node.type === 'member' && node.name === 'folder';

/**
 * A base's expression with the vault's paths made the notebook's (PEN-273): the text given to
 * `inFolder(…)` and `file(…)`, compared with `file.folder` or `file.path`, or that `file.folder`
 * or `file.path` starts with. An expression that doesn't parse stays as it was.
 */
export function notebookPaths(expression: string, root: string): string {
  const parsed = parseExpression(expression);
  if (!parsed.ok) return expression;
  const found: { start: number; end: number; text: string }[] = [];
  const path = (node: ExprNode | undefined, folder = true) => {
    if (node?.type === 'string') {
      found.push({
        start: node.start,
        end: node.end,
        text: JSON.stringify(inNotebook(root, node.value, folder)),
      });
    }
  };
  const visit = (node: ExprNode): void => {
    switch (node.type) {
      case 'call': {
        const callee = node.callee;
        if (callee.type === 'member' && callee.name === 'inFolder') path(node.args[0]);
        else if (
          callee.type === 'member' &&
          callee.name === 'startsWith' &&
          isPathFact(callee.object)
        )
          path(node.args[0], false);
        else if (callee.type === 'name' && callee.name === 'file') path(node.args[0], false);
        visit(callee);
        node.args.forEach(visit);
        return;
      }
      case 'binary':
        if (node.operator === '==' || node.operator === '!=') {
          if (isPathFact(node.left)) path(node.right, isFolderFact(node.left));
          else if (isPathFact(node.right)) path(node.left, isFolderFact(node.right));
        }
        visit(node.left);
        visit(node.right);
        return;
      case 'member':
        visit(node.object);
        return;
      case 'index':
        visit(node.object);
        visit(node.index);
        return;
      case 'unary':
        visit(node.operand);
        return;
      case 'list':
        node.items.forEach(visit);
        return;
      case 'object':
        for (const entry of node.entries) visit(entry.value);
        return;
      default:
        return;
    }
  };
  visit(parsed.node);
  let out = expression;
  for (const each of found.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, each.start) + each.text + out.slice(each.end);
  }
  return out;
}

function filterPaths(filter: BaseFilter, root: string): BaseFilter {
  if (typeof filter === 'string') return notebookPaths(filter, root);
  if ('and' in filter) return { and: filter.and.map((each) => filterPaths(each, root)) };
  if ('or' in filter) return { or: filter.or.map((each) => filterPaths(each, root)) };
  return { not: filter.not.map((each) => filterPaths(each, root)) };
}

/**
 * A `.base` file's definition as the notebook's: paths under the vault's folder, each view's name
 * its own (Obsidian allows two the same), and a Table when it has no view.
 */
function importedBase(base: BaseDefinition, root: string, newId: () => string): BaseDefinition {
  const views: BaseDefinition['views'][number][] = [];
  for (const view of base.views) {
    views.push({
      ...view,
      name: uniqueViewName(views, view.name),
      ...(view.filters !== undefined ? { filters: filterPaths(view.filters, root) } : {}),
    });
  }
  if (views.length === 0) {
    views.push({ id: newId(), type: 'table', name: 'Table', order: ['file.name'] });
  }
  return {
    ...base,
    ...(base.filters !== undefined ? { filters: filterPaths(base.filters, root) } : {}),
    formulas: Object.fromEntries(
      Object.entries(base.formulas).map(([name, text]) => [name, notebookPaths(text, root)]),
    ),
    views,
  };
}

const decoder = new TextDecoder();

/** A frontmatter `created` (ms): a day alone is that day here, not at Greenwich; null if no date. */
function createdAt(text: string): number | null {
  const at = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text.trim()) ? `${text.trim()}T00:00` : text);
  return Number.isFinite(at) ? at : null;
}

/**
 * The plan for importing `vault`: what to make, what to copy, and what stays behind and why.
 * Reads every note, and each file a note shows or links (once).
 */
export async function planObsidianImport(
  vault: Vault,
  options: PlanOptions,
): Promise<ObsidianPlan> {
  const before: ImportedBefore = options.before ?? { notes: new Map(), folders: new Map() };
  const leftOut: LeftOut[] = [];
  const noteEntries: VaultEntry[] = [];
  const fileEntries = new Map<string, VaultEntry>();
  const baseEntries: VaultEntry[] = [];
  let settings = false;
  let trash = false;
  for (const entry of [...vault.entries].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const parts = entry.path.split('/');
    if (parts[0] === '.obsidian') {
      settings = true;
      continue;
    }
    if (parts[0] === '.trash') {
      trash = true;
      continue;
    }
    // Other hidden files and folders (`.git`, `.DS_Store`) aren't the vault's notes.
    if (parts.some((part) => part.startsWith('.'))) continue;
    const ext = extension(entry.path);
    if (ext === 'canvas') leftOut.push({ path: entry.path, reason: 'canvas' });
    else if (ext === 'base') baseEntries.push(entry);
    else if (ext === 'md') noteEntries.push(entry);
    else fileEntries.set(entry.path, entry);
  }
  if (settings) leftOut.unshift({ path: '.obsidian/', reason: 'settings' });
  if (trash) leftOut.unshift({ path: '.trash/', reason: 'trash' });

  const typesEntry = vault.entries.find((entry) => entry.path === '.obsidian/types.json');
  const types = readTypes(typesEntry ? decoder.decode(await vault.read(typesEntry.path)) : null);

  // Every note gets its id before any is read, so links between them resolve.
  const ids = new Map<string, string>();
  const fresh: VaultEntry[] = [];
  let skipped = 0;
  for (const entry of noteEntries) {
    const old = before.notes.get(spelled(entry.path));
    if (old) {
      ids.set(entry.path, old);
      skipped++;
    } else if (entry.size > MAX_NOTE_MARKDOWN_BYTES) {
      leftOut.push({ path: entry.path, reason: 'long' });
    } else {
      ids.set(entry.path, options.newId());
      fresh.push(entry);
    }
  }
  const notes = new PathIndex([...ids.keys()].map((path) => [withoutMd(path), path]));
  const files = new PathIndex([...fileEntries.keys()].map((path) => [path, path]));

  /** A link's file, when the link names one with an extension other than `.md`. */
  const fileFor = (target: string, from: string): string | null => {
    const ext = extension(target.trim());
    return ext && ext !== 'md' ? files.find(target, from) : null;
  };
  const noteFor = (target: string, from: string): string | null => {
    const path = notes.find(withoutMd(target.trim()), from);
    return path ? (ids.get(path) ?? null) : null;
  };

  interface Read {
    readonly entry: VaultEntry;
    readonly json: DocJson;
    readonly meta: ReturnType<typeof readNoteMeta>;
    readonly properties: Property[];
  }
  const read: Read[] = [];
  const used = new Set<string>();
  let done = 0;
  for (const entry of fresh) {
    const markdown = decoder.decode(await vault.read(entry.path));
    const links = {
      resolve: (target: string) =>
        fileFor(target, entry.path) ? null : noteFor(target, entry.path),
      linkText: () => null,
    };
    const parsed = parseMarkdown(markdown, { links });
    let json = parsed.doc.toJSON() as DocJson;
    let meta: ReturnType<typeof readNoteMeta> = {};
    const properties: Property[] = [];
    const frontmatter = parsed.frontmatter;
    if (frontmatter && frontmatter.errors.length > 0) {
      // Not YAML: kept, as it was written, at the top of the note.
      leftOut.push({ path: entry.path, reason: 'frontmatter' });
      json = {
        ...json,
        content: [
          {
            type: 'codeBlock',
            attrs: { language: 'yaml', meta: null },
            content: frontmatter.source ? [{ type: 'text', text: frontmatter.source }] : [],
          },
          ...(json.content ?? []),
        ],
      };
    } else if (frontmatter) {
      meta = readNoteMeta(frontmatter);
      const kept = new Set(['title', 'tags', 'created', 'description']);
      if (meta.created && createdAt(meta.created) === null) kept.delete('created');
      for (const key of frontmatterKeys(frontmatter) ?? []) {
        if (!kept.has(key) && propertyNameProblem(key) !== null) {
          leftOut.push({ path: entry.path, reason: 'field', detail: key });
        }
      }
      for (const property of readFrontmatterProperties(frontmatter)) {
        if (propertyValueProblem(property.value) !== null) {
          leftOut.push({ path: entry.path, reason: 'property', detail: property.name });
        } else if (properties.length >= PROPERTY_LIMITS.count) {
          leftOut.push({ path: entry.path, reason: 'count', detail: property.name });
        } else {
          properties.push(typed(property, types.get(property.name)));
        }
      }
    }
    walkDoc(json, (node) => {
      for (const target of fileTargets(node)) {
        const path = fileFor(target, entry.path) ?? localFile(target, entry.path);
        if (path) used.add(path);
      }
    });
    read.push({ entry, json, meta, properties });
    options.progress?.(++done, fresh.length);
  }

  /** A picture's or link's address as a file in the vault (`![](img/a.png)`, `[a](a.pdf)`). */
  function localFile(url: string, from: string): string | null {
    const target = localTarget(url);
    if (target === null || extension(target) === 'md') return null;
    return files.find(target, from);
  }

  // Each file the notes use, stored once by its content.
  const stored = new Map<string, StoredFile>();
  const out = new Map<string, Uint8Array>();
  for (const path of [...used].sort()) {
    const entry = fileEntries.get(path)!;
    if (entry.size > MAX_ATTACHMENT_BYTES) {
      leftOut.push({ path, reason: 'large' });
      continue;
    }
    const bytes = await vault.read(path);
    const type = sniffFileType(bytes);
    const href = filePath(await sha256Hex(new Uint8Array(bytes)), type, basename(path));
    out.set(href, bytes);
    stored.set(path, { href, image: isImageType(type) });
  }
  // Brought in by an earlier run, with the notes that name them: not left out by this one.
  const others = new Set([...fileEntries.keys()].filter((path) => !used.has(path)));
  if (skipped > 0 && others.size > 0) {
    for (const entry of noteEntries) {
      if (!before.notes.has(spelled(entry.path))) continue;
      const markdown = spelled(decoder.decode(await vault.read(entry.path)));
      for (const path of others) {
        const name = spelled(basename(path));
        if (markdown.includes(name) || markdown.includes(encodeURI(name))) others.delete(path);
      }
    }
  }
  for (const path of others) {
    const entry = fileEntries.get(path)!;
    leftOut.push({ path, reason: entry.size > MAX_ATTACHMENT_BYTES ? 'large' : 'unused' });
  }

  // Folders: each one holding a new note, and its parents, unless an earlier run made it.
  const folders: PlannedFolder[] = [];
  const placed = new Map<string, string | null>();
  const place = (path: string): string | null => {
    if (placed.has(path)) return placed.get(path)!;
    const existing = before.folders.get(spelled(path));
    if (existing) {
      placed.set(path, existing);
      return existing;
    }
    const parent = path === '' ? null : place(dirname(path));
    const key = folderKey(path);
    folders.push({ key, name: path === '' ? vault.name : spelled(basename(path)), parent });
    placed.set(path, key);
    return key;
  };

  let unresolved = 0;
  const planned: PlannedNote[] = [];
  for (const { entry, json, meta, properties } of read) {
    const body = rewrite(json, entry.path);
    walkDoc(body, (node) => {
      // A link to a note that wasn't in the vault; a missing picture or file isn't one.
      if ((node.type === 'wikilink' || node.type === 'embed') && node.attrs?.['noteId'] === null) {
        const ext = extension(text(node.attrs, 'target').trim());
        if (ext === null || ext === 'md') unresolved++;
      }
    });
    planned.push({
      id: ids.get(entry.path)!,
      path: entry.path,
      folder: place(dirname(entry.path)),
      title: (meta.title ?? spelled(withoutMd(basename(entry.path))))
        .replace(/[\r\n]+/g, ' ')
        .trim(),
      created: (meta.created ? createdAt(meta.created) : null) ?? entry.created ?? null,
      body: schema.nodeFromJSON(body),
      tags: vaultTags(meta.tags),
      properties,
      description: meta.description?.trim() || null,
    });
  }

  // Bases (PEN-273), each where its file was, unless an earlier run brought it in.
  const root = options.rootPath ?? vault.name;
  const bases: PlannedBase[] = [];
  for (const entry of baseEntries) {
    if (before.notes.has(spelled(entry.path))) continue;
    const { definition, problems } = parseBaseYaml(
      decoder.decode(await vault.read(entry.path)),
      options.newId,
    );
    if (problems.length > 0) {
      leftOut.push({ path: entry.path, reason: 'base', detail: problems[0]! });
      continue;
    }
    const base = importedBase(definition, root, options.newId);
    bases.push({
      id: options.newId(),
      path: entry.path,
      folder: place(dirname(entry.path)),
      title: spelled(basename(entry.path)).replace(/\.base$/i, ''),
      created: entry.created ?? null,
      definition: base,
      notShown: base.views
        .filter((view) => !isShownLayout(view.type) && !SHIPPED_LAYOUTS.includes(view.type))
        .map((view) => view.name),
    });
  }

  /** The note's body with its links to files and pictures pointing at their stored copies. */
  function rewrite(node: DocJson, from: string): DocJson {
    if (!node.content) return node;
    const content: DocJson[] = [];
    for (const child of node.content) {
      content.push(...replace(child, from).map((each) => rewrite(each, from)));
    }
    return { ...node, content };
  }

  function storedFor(target: string, from: string): StoredFile | null {
    const path = fileFor(target, from) ?? localFile(target, from);
    return path ? (stored.get(path) ?? null) : null;
  }

  function replace(node: DocJson, from: string): DocJson[] {
    const attrs = node.attrs ?? {};
    const marks = node.marks;
    const withMarks = (each: DocJson): DocJson => (marks ? { ...each, marks } : each);
    if (node.type === 'embed' || node.type === 'wikilink') {
      const target = text(attrs, 'target');
      const file = attrs['noteId'] ? null : storedFor(target, from);
      if (!file) return [node];
      const alias = (attrs['alias'] as string | null) ?? null;
      const size = embedSize(alias);
      const inline =
        node.type === 'embed' && file.image
          ? picture(file.href, '', size)
          : withMarks({
              type: 'attachment',
              attrs: { href: file.href, name: size || alias === null ? basename(target) : alias },
            });
      return node.type === 'embed' ? [{ type: 'paragraph', content: [inline] }] : [inline];
    }
    if (node.type === 'rawInline') {
      // `![[photo.png]]` within a line of text.
      const match = /^!\[\[([^\]]+)\]\]$/.exec(text(attrs, 'markdown'));
      if (!match) return [node];
      const reference = parseWikiReference(match[1]!);
      const file = storedFor(reference.target, from);
      if (!file) return [node];
      const size = embedSize(reference.alias);
      return [
        withMarks(
          file.image
            ? picture(file.href, '', size)
            : {
                type: 'attachment',
                attrs: { href: file.href, name: basename(reference.target) },
              },
        ),
      ];
    }
    if (node.type === 'image') {
      const file = storedFor(text(attrs, 'src'), from);
      // Its link, when it is one to a file: `[![…](plan.png)](plan.pdf)`.
      const linked = marks?.map((mark) => {
        const to = mark.type === 'link' ? storedFor(text(mark.attrs, 'href'), from) : null;
        return to ? { ...mark, attrs: { ...mark.attrs, href: to.href } } : mark;
      });
      return [
        {
          ...node,
          attrs: { ...attrs, ...(file ? { src: file.href } : {}) },
          ...(linked ? { marks: linked } : {}),
        },
      ];
    }
    if (node.type === 'text' && marks?.some((mark) => mark.type === 'link')) {
      // `[text](paper.pdf)` and `[text](Other%20Note.md)`.
      const link = marks.find((mark) => mark.type === 'link')!;
      const href = text(link.attrs, 'href');
      const others = marks.filter((mark) => mark !== link);
      const rest = (each: DocJson): DocJson => (others.length ? { ...each, marks: others } : each);
      const target = localTarget(href);
      if (target === null) return [node];
      if (extension(target) === 'md' || extension(target) === null) {
        const noteId = noteFor(target, from);
        if (!noteId) return [node];
        const heading = href.includes('#') ? decoded(href.split('#')[1]!) : null;
        return [
          rest({
            type: 'wikilink',
            attrs: { noteId, target: withoutMd(basename(target)), heading, alias: node.text ?? '' },
          }),
        ];
      }
      const file = storedFor(href, from);
      if (!file) return [node];
      return [rest({ type: 'attachment', attrs: { href: file.href, name: node.text ?? '' } })];
    }
    return [node];
  }

  return {
    vault: vault.name,
    folders,
    notes: planned,
    bases,
    schema: Object.fromEntries([...types].filter(([name]) => propertyNameProblem(name) === null)),
    files: out,
    leftOut,
    skipped,
    unresolved,
  };
}

function picture(
  src: string,
  alt: string,
  size: { width: number | null; height: number | null } | null,
): DocJson {
  return {
    type: 'image',
    attrs: { src, alt, title: null, width: size?.width ?? null, height: size?.height ?? null },
  };
}

/** Each address in a node that may name a file in the vault. */
function fileTargets(node: DocJson): string[] {
  const attrs = node.attrs ?? {};
  switch (node.type) {
    case 'embed':
    case 'wikilink':
      return attrs['noteId'] ? [] : [text(attrs, 'target')];
    case 'image':
      return [text(attrs, 'src'), ...linkTargets(node)];
    case 'rawInline': {
      const match = /^!\[\[([^\]]+)\]\]$/.exec(text(attrs, 'markdown'));
      return match ? [parseWikiReference(match[1]!).target] : [];
    }
    case 'text':
      return linkTargets(node);
    default:
      return [];
  }
}

const linkTargets = (node: DocJson): string[] =>
  (node.marks ?? []).filter((mark) => mark.type === 'link').map((mark) => text(mark.attrs, 'href'));

/** A node's or mark's text attribute, or `''`. */
function text(attrs: Record<string, unknown> | undefined, name: string): string {
  const value = attrs?.[name];
  return typeof value === 'string' ? value : '';
}
