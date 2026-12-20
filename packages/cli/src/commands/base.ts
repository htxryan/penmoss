/**
 * `penmoss base` (PEN-272, B13): a notebook's bases from the command line, as agents reach them
 * with the base tools. `ls` lists them, `show` prints one's `.base` YAML, `query` runs a view,
 * `new` makes one and `set` changes it: a whole YAML file, changes as JSON, a title.
 */
import { isUlid } from '@penmoss/core/ids';
import { isShortNoteRef } from '@penmoss/core/note-ref';
import { counted } from '@penmoss/core/words';
import type { LocalNotebook } from '@penmoss/git-notebook/local';
import { UsageError } from '../args';
import type { Command, Context } from '../command';
import { CliError, EXIT } from '../errors';
import { resolveFolder } from '../refs';

/** One change, as `update_base` takes it (`@penmoss/model/base-edit`'s BaseChange). */
type BaseChange = NonNullable<Parameters<LocalNotebook['updateBase']>[1]['changes']>[number];

const SUBCOMMANDS = ['ls', 'show', 'query', 'new', 'set'] as const;
type Subcommand = (typeof SUBCOMMANDS)[number];

interface BaseRef {
  readonly id: string;
  readonly title: string;
}

/** A base by its id, its short reference or its title (ignoring case); a shared title lists them. */
async function resolveBase(context: Context, ref: string): Promise<BaseRef> {
  const name = ref.trim();
  if (!name) throw new UsageError('missing base');
  return context.read((notebook) => {
    if (isUlid(name.toUpperCase()) || isShortNoteRef(name)) {
      const id = isUlid(name.toUpperCase()) ? name.toUpperCase() : notebook.noteIdOf(name);
      const about = notebook.aboutBase(id);
      return { id: about.id, title: about.title };
    }
    const wanted = name.toLowerCase();
    const found = notebook.listBases().filter((base) => base.title.toLowerCase() === wanted);
    if (found.length === 1) return { id: found[0]!.id, title: found[0]!.title };
    if (found.length === 0) {
      throw new CliError(EXIT.NOT_FOUND, `No base titled “${name}”.`, 'not_found', undefined, [
        'List the bases with: penmoss base ls',
      ]);
    }
    throw new CliError(
      EXIT.USAGE,
      `${found.length} bases are titled “${name}”: name one by its id.`,
      'ambiguous',
      { bases: found.map((base) => ({ id: base.id, folder: base.folder })) },
      found.map((base) => `${base.id}  ${base.folder ?? '(top level)'}`),
    );
  });
}

/** A `.base` file's YAML from `--yaml`: a file's path, or `-` for stdin. */
async function yamlArgument(context: Context): Promise<string | undefined> {
  const from = context.string('yaml');
  if (from === undefined) return undefined;
  if (from === '-') return context.io.stdin.read();
  const readFile = context.io.readFile;
  if (!readFile) throw new UsageError('--yaml - reads the base from stdin here');
  return new TextDecoder().decode(await readFile(from));
}

/** `--change` JSON objects, each a change with its `op`. */
function changesArgument(context: Context): BaseChange[] {
  return context.list('change').map((text) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new UsageError(`--change takes a JSON object, not “${text}”`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new UsageError(`--change takes a JSON object, not “${text}”`);
    }
    if (typeof (parsed as { op?: unknown }).op !== 'string') {
      throw new UsageError(
        'each --change has an op, e.g. {"op":"addView","name":"Board","layout":"kanban"}',
      );
    }
    return parsed as BaseChange;
  });
}

/** A base's folder and title, `Reading/Reading List`. */
const placeOf = (base: { readonly folder: string | null; readonly title: string }) =>
  `${base.folder ? `${base.folder}/` : ''}${base.title || 'Untitled'}`;

const viewsText = (views: readonly { readonly name: string; readonly type: string }[]) =>
  views.map((view) => `${view.name} (${view.type === 'kanban' ? 'board' : view.type})`).join(', ');

async function list(context: Context): Promise<void> {
  const folder = context.string('folder');
  const folderId = folder === undefined ? undefined : await resolveFolder(context, folder);
  const bases = await context.read((notebook) =>
    notebook.listBases(folderId === undefined ? {} : { folderId }),
  );
  context.emit({ bases }, () =>
    bases.length === 0
      ? 'No bases.'
      : bases.map((base) => `${base.id}  ${placeOf(base)}  ${viewsText(base.views)}`),
  );
}

async function show(context: Context, ref: string): Promise<void> {
  const base = await resolveBase(context, ref);
  const read = await context.read((notebook) => notebook.readBaseFile(base.id));
  context.emit(read, () => read.yaml);
}

async function query(context: Context, ref: string): Promise<void> {
  const base = await resolveBase(context, ref);
  const view = context.string('view');
  const offset = context.number('offset');
  const page = {
    ...(offset !== undefined ? { offset } : {}),
    limit: context.number('limit') ?? 100,
  };
  const result = await context.read((notebook) =>
    notebook.queryBase({ id: base.id, ...(view !== undefined ? { view } : {}), ...page }),
  );
  if (context.json) {
    context.emit(result, () => '');
    return;
  }
  const table = await context.read((notebook) =>
    notebook.exportBase({
      id: base.id,
      ...(view !== undefined ? { view } : {}),
      format: 'markdown',
      ...page,
    }),
  );
  const first = (offset ?? 0) + 1;
  const last = Math.min(result.total, (offset ?? 0) + page.limit);
  context.emit(result, () => [
    `${result.view.name}: ${counted(result.total, 'note')}` +
      (first > 1 || last < result.total
        ? `, ${first === last ? `row ${first}` : `rows ${first}–${last}`} shown`
        : ''),
    table.text,
    ...(last < result.total ? [`Next: --offset ${last}`] : []),
  ]);
}

async function make(context: Context, title: string | undefined): Promise<void> {
  const folder = context.string('folder');
  const folderId = folder === undefined ? null : await resolveFolder(context, folder);
  const yaml = await yamlArgument(context);
  const about = await context.write((notebook) => {
    const id = notebook.createBase({
      folderId,
      ...(title !== undefined ? { title } : {}),
      ...(yaml !== undefined ? { yaml } : {}),
    });
    return notebook.aboutBase(id);
  });
  context.emit(about, () => `Made ${placeOf(about)}: ${viewsText(about.views)}`);
}

async function change(context: Context, ref: string): Promise<void> {
  const yaml = await yamlArgument(context);
  const changes = changesArgument(context);
  const title = context.string('title');
  if (yaml === undefined && changes.length === 0 && title === undefined) {
    throw new UsageError('give --yaml, --change or --title');
  }
  const base = await resolveBase(context, ref);
  const about = await context.write((notebook) => {
    notebook.updateBase(base.id, {
      ...(yaml !== undefined ? { yaml } : {}),
      changes,
      ...(title !== undefined ? { title } : {}),
    });
    return notebook.aboutBase(base.id);
  });
  context.emit(about, () => `Changed ${placeOf(about)}: ${viewsText(about.views)}`);
}

export const base: Command = {
  name: 'base',
  onNotebook: 'change',
  summary: 'List, show, query, make and change bases',
  usage: [
    'base ls [--folder <folder>]',
    'base show <base>',
    'base query <base> [--view <name>] [--limit <n>] [--offset <n>]',
    'base new [<title>] [--folder <folder>] [--yaml <file>|-]',
    'base set <base> [--yaml <file>|-] [--change <json>…] [--title <title>]',
  ],
  description: [
    'A base is a saved view over notes and their properties: a filter, formulas, and views (a table, a board or cards), kept as an Obsidian .base file. Name one by its id, its short id or its title.',
    'show prints its .base YAML (--json adds its definition as JSON). query runs a view, the first unless --view names one: a table of its notes, or with --json its rows, values, groups and summaries, --limit at a time from --offset.',
    'new makes one in --folder (the top level without it): one Table of the folder’s notes, or exactly the YAML --yaml gives. set changes one: --yaml replaces its whole definition (a view keeps its place in the apps while its name is kept), each --change is a JSON change applied in order, --title renames it. They are applied all or none.',
    'A change is {"op":…}: addView {name, layout: table, kanban, cards, list or a plugin’s layout such as map}, renameView {view, name}, duplicateView {view}, deleteView {view}, setView {view, key: order, sort, groupBy, groupOrder, summaries or limit, value}, setSetting {view, key, value}, setFilter {scope: all or view, view, expression}, setFormula {name, expression}, setDisplayName {property, name}, setNewNotesIn {folderId}.',
  ],
  flags: [
    { name: 'folder', type: 'string', value: 'folder', description: 'The folder (its path or id)' },
    { name: 'view', type: 'string', value: 'name', description: 'The view to query' },
    { name: 'limit', type: 'integer', value: 'n', description: 'Rows at a time (default 100)' },
    {
      name: 'offset',
      type: 'integer',
      value: 'n',
      description: 'The first row (next from --json)',
    },
    {
      name: 'yaml',
      type: 'string',
      value: 'file',
      description: 'A .base file’s YAML (- for stdin)',
    },
    { name: 'change', type: 'list', value: 'json', description: 'A change to apply (repeat)' },
    { name: 'title', type: 'string', value: 'title', description: 'A new title' },
  ],
  examples: [
    'penmoss base ls',
    'penmoss base new "Reading List" --folder Reading',
    'penmoss base set "Reading List" --change \'{"op":"addView","name":"By Status","layout":"kanban"}\'',
    'penmoss base query "Reading List" --view "By Status" --json',
    'penmoss base show "Reading List" > "Reading List.base"',
    'penmoss base set "Reading List" --yaml "Reading List.base"',
  ],
  async run(context) {
    const [action, ref, extra] = context.positionals;
    if (action === undefined) throw new UsageError(`missing what to do: ${SUBCOMMANDS.join(', ')}`);
    if (!(SUBCOMMANDS as readonly string[]).includes(action)) {
      throw new UsageError(`unknown base command “${action}” (${SUBCOMMANDS.join(', ')})`);
    }
    if (extra !== undefined) {
      throw new UsageError(`unexpected argument “${extra}” (quote a title with spaces)`);
    }
    const needsBase = (what: string) => {
      if (ref === undefined) throw new UsageError(`missing base to ${what}`);
      return ref;
    };
    switch (action as Subcommand) {
      case 'ls':
        if (ref !== undefined) throw new UsageError(`unexpected argument “${ref}”`);
        return list(context);
      case 'show':
        return show(context, needsBase('show'));
      case 'query':
        return query(context, needsBase('query'));
      case 'new':
        return make(context, ref);
      case 'set':
        return change(context, needsBase('change'));
    }
  },
};
