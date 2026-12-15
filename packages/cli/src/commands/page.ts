/**
 * `penmoss page` (PEN-296 T5): a notebook's pages from the command line, as agents reach them
 * with the page tools. A page is a small web app kept as one item: its HTML, CSS and JavaScript
 * files. `new` makes one, `show` lists its files or prints one, `write`, `edit`, `rm` and `mv`
 * change one file, and `check` runs Pages' own check of what the page names but lacks.
 */
import { isUlid } from '@penmoss/core/ids';
import { isShortNoteRef } from '@penmoss/core/note-ref';
import { PAGE_TEMPLATES } from '@penmoss/plugin-pages/templates';
import { PAGES_ID } from '@penmoss/plugins/shipped';
import type { AgentKind } from '@penmoss/plugins/agent';
import { UsageError } from '../args';
import type { Command, Context } from '../command';
import { CliError, EXIT } from '../errors';
import { resolveFolder } from '../refs';

const KIND = `${PAGES_ID}/page`;
const SUBCOMMANDS = ['new', 'show', 'write', 'edit', 'rm', 'mv', 'check', 'data'] as const;
type Subcommand = (typeof SUBCOMMANDS)[number];

/** Pages' kind here, with its code tools, or why there is none. */
async function pagesKind(context: Context): Promise<AgentKind> {
  const kinds = (await context.session?.plugins?.kinds()) ?? [];
  const found = kinds.find((each) => each.kind === KIND);
  if (!found) {
    throw new CliError(
      EXIT.USAGE,
      'Pages is turned off for this notebook on this computer.',
      'kind_not_here',
      undefined,
      [`Turn it on with: penmoss plugin on ${PAGES_ID}`],
    );
  }
  return found;
}

interface PageRef {
  readonly id: string;
  readonly title: string;
}

/** A page by its id, its short reference or its title (ignoring case). */
async function resolvePage(context: Context, ref: string): Promise<PageRef> {
  const name = ref.trim();
  if (!name) throw new UsageError('missing page');
  return context.read((notebook) => {
    if (isUlid(name.toUpperCase()) || isShortNoteRef(name)) {
      const id = isUlid(name.toUpperCase()) ? name.toUpperCase() : notebook.noteIdOf(name);
      const page = notebook.readItem(id, KIND);
      return { id, title: page.title };
    }
    const found = notebook
      .listNotes({ title: name, limit: 5_000, items: true })
      .notes.filter((each) => each.kind === KIND);
    if (found.length === 1) return { id: found[0]!.id, title: found[0]!.title };
    if (found.length === 0) {
      throw new CliError(EXIT.NOT_FOUND, `No page titled “${name}”.`, 'not_found', undefined, [
        'Find it with: penmoss search <words>',
      ]);
    }
    throw new CliError(
      EXIT.USAGE,
      `${found.length} pages are titled “${name}”: name one by its id.`,
      'ambiguous',
      { pages: found.map((each) => ({ id: each.id })) },
      found.map((each) => each.id),
    );
  });
}

const decoder = new TextDecoder('utf-8', { fatal: true });

/** A folder's text files, by path; pictures and other binary files are left out, and named. */
async function folderFiles(
  context: Context,
  folder: string,
): Promise<{ files: Record<string, string>; skipped: string[] }> {
  const { readFolder, readFile } = context.io;
  if (!readFolder || !readFile) throw new UsageError('--from reads no folders here');
  const { entries } = await readFolder(folder);
  const files: Record<string, string> = {};
  const skipped: string[] = [];
  for (const entry of entries) {
    if (entry.path.split('/').some((part) => part.startsWith('.'))) continue;
    try {
      files[entry.path] = decoder.decode(await readFile(`${folder}/${entry.path}`));
    } catch {
      skipped.push(entry.path);
    }
  }
  return { files, skipped };
}

/** The text `write` puts in a file: --text, --file, or stdin with --file -. */
async function textArgument(context: Context): Promise<string> {
  const text = context.string('text');
  const file = context.string('file');
  if ((text === undefined) === (file === undefined)) throw new UsageError('give --text or --file');
  if (text !== undefined) return text;
  if (file === '-') return context.io.stdin.read();
  if (!context.io.readFile) throw new UsageError('--file - reads the text from stdin here');
  return new TextDecoder().decode(await context.io.readFile(file!));
}

async function make(context: Context, title: string): Promise<void> {
  await pagesKind(context);
  const folder = context.string('folder');
  const folderId = folder === undefined ? null : await resolveFolder(context, folder);
  const from = context.string('from');
  const { files, skipped } = from
    ? await folderFiles(context, from)
    : { files: { ...PAGE_TEMPLATES[0]!.files }, skipped: [] };
  const made = await context.write((notebook) => {
    const id = notebook.createItem({ folderId, kind: KIND, ext: 'page', title, files });
    return { id, title: notebook.readItem(id, KIND).title, files: Object.keys(files) };
  });
  context.emit({ ...made, skipped }, () => [
    `Made the page ${made.title} (${made.id}): ${made.files.join(', ')}`,
    ...(skipped.length > 0 ? [`Left out (not text): ${skipped.join(', ')}`] : []),
  ]);
}

async function show(context: Context, ref: string, path: string | undefined): Promise<void> {
  const page = await resolvePage(context, ref);
  if (path !== undefined) {
    const text = await context.read((notebook) => notebook.readItemFile(page.id, KIND, path));
    context.emit({ id: page.id, path, text }, () => text);
    return;
  }
  const item = await context.read((notebook) => notebook.readItem(page.id, KIND));
  const files = item.files.map((file) =>
    file.kind === 'text'
      ? { path: file.path, kind: 'text', chars: file.text.length }
      : { path: file.path, kind: 'attachment' },
  );
  context.emit({ id: item.id, title: item.title, folderId: item.folderId, files }, () => [
    `${item.title} (${item.id})`,
    ...files.map((file) =>
      'chars' in file ? `  ${file.path}  ${file.chars} characters` : `  ${file.path}  attachment`,
    ),
  ]);
}

async function write(context: Context, ref: string, path: string): Promise<void> {
  const text = await textArgument(context);
  const page = await resolvePage(context, ref);
  const done = await context.write((notebook) => notebook.writeItemFile(page.id, KIND, path, text));
  context.emit({ id: page.id, path, [done]: true }, () =>
    done === 'same'
      ? `${path} already held that.`
      : `${done === 'created' ? 'Made' : 'Changed'} ${path}.`,
  );
}

async function edit(context: Context, ref: string, path: string): Promise<void> {
  const find = context.string('find');
  const replace = context.string('replace');
  if (find === undefined || replace === undefined)
    throw new UsageError('give --find and --replace');
  const page = await resolvePage(context, ref);
  const replaced = await context.write((notebook) =>
    notebook.editItemFile(page.id, KIND, path, { find, replace, all: context.bool('all') }),
  );
  context.emit(
    { id: page.id, path, replaced },
    () => `Replaced ${replaced === 1 ? 'it' : `${replaced} times`} in ${path}.`,
  );
}

async function remove(context: Context, ref: string, path: string): Promise<void> {
  const page = await resolvePage(context, ref);
  await context.write((notebook) => notebook.deleteItemFile(page.id, KIND, path));
  context.emit({ id: page.id, deleted: path }, () => `Removed ${path}.`);
}

async function move(context: Context, ref: string, from: string, to: string): Promise<void> {
  const page = await resolvePage(context, ref);
  await context.write((notebook) => notebook.renameItemFile(page.id, KIND, from, to));
  context.emit({ id: page.id, from, to }, () => `Moved ${from} to ${to}.`);
}

async function check(context: Context, ref: string): Promise<void> {
  const tool = (await pagesKind(context)).code.find((each) => each.name === 'check_page');
  if (!tool) throw new Error('Pages has no check_page');
  const page = await resolvePage(context, ref);
  const item = await context.read((notebook) => notebook.readItem(page.id, KIND));
  const files: Record<string, string> = {};
  const attachments: string[] = [];
  for (const file of item.files) {
    if (file.kind === 'text') files[file.path] = file.text;
    else attachments.push(file.path);
  }
  const answer = await tool.run({ files, attachments, args: {} });
  if ('error' in answer) {
    throw new CliError(EXIT.ERROR, `check_page stopped: ${answer.error}`, 'tool_failed');
  }
  context.emit({ id: page.id, result: answer.text }, () => answer.text);
}

async function dataCmd(
  context: Context,
  ref: string,
  op: string | undefined,
  a: string | undefined,
  b: string | undefined,
): Promise<void> {
  const page = await resolvePage(context, ref);
  if (op === undefined) {
    const out = await context.read((notebook) => notebook.readItemData(page.id, KIND));
    const totalKeys = out.stats.keyCount + out.stats.sharedKeyCount;
    context.emit({ id: page.id, title: page.title, stats: out.stats, ...out.snapshot }, () => [
      `${page.title} (${page.id}): ${totalKeys} keys, ${out.stats.collectionCount} collections (${out.stats.recordCount} records), ${out.stats.bytes} B`,
      ...(out.stats.bytes > 0 ? [JSON.stringify(out.snapshot, null, 2)] : []),
    ]);
    return;
  }
  switch (op) {
    case 'get': {
      if (!a) throw new UsageError('give a key: penmoss page data <page> get <key>');
      const out = await context.read((notebook) => notebook.readItemData(page.id, KIND));
      const shared = context.bool('shared');
      const bag = shared ? out.snapshot.shared : out.snapshot.kv;
      const exists = Boolean(bag && Object.prototype.hasOwnProperty.call(bag, a));
      const value = exists ? bag![a] : null;
      context.emit({ id: page.id, key: a, shared, exists, value }, () =>
        exists ? JSON.stringify(value, null, 2) : '(not set)',
      );
      return;
    }
    case 'set': {
      if (!a || b === undefined) {
        throw new UsageError('give key and JSON value: penmoss page data <page> set <key> <json>');
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(b);
      } catch {
        parsed = b;
      }
      const shared = context.bool('shared');
      const res = await context.write((notebook) =>
        notebook.writeItemData(
          page.id,
          KIND,
          shared ? { sharedSet: { [a]: parsed } } : { set: { [a]: parsed } },
        ),
      );
      context.emit({ id: page.id, key: a, value: parsed, stats: res.stats }, () => `Set ${a}.`);
      return;
    }
    case 'rm': {
      if (!a) throw new UsageError('give a key: penmoss page data <page> rm <key>');
      const shared = context.bool('shared');
      const res = await context.write((notebook) =>
        notebook.writeItemData(page.id, KIND, shared ? { sharedDelete: [a] } : { delete: [a] }),
      );
      context.emit({ id: page.id, deleted: a, stats: res.stats }, () => `Removed ${a}.`);
      return;
    }
    case 'list': {
      if (a && context.bool('csv')) {
        const csv = await context.read((notebook) =>
          notebook.exportItemCollectionCsv(page.id, KIND, a),
        );
        context.emit({ id: page.id, collection: a, csv }, () => csv.trimEnd());
        return;
      }
      const out = await context.read((notebook) => notebook.readItemData(page.id, KIND));
      if (a) {
        const records = out.snapshot.collections[a] ?? [];
        context.emit({ id: page.id, collection: a, records }, () =>
          records.length === 0
            ? `No records in “${a}”.`
            : records.map((r) => `${r.id}  ${JSON.stringify(r)}`),
        );
        return;
      }
      const onlyShared = context.bool('shared');
      const keys = onlyShared ? [] : Object.keys(out.snapshot.kv);
      const sharedKeys = Object.keys(out.snapshot.shared ?? {});
      const cols = onlyShared ? [] : Object.keys(out.snapshot.collections);
      context.emit(
        {
          id: page.id,
          keys: onlyShared ? sharedKeys : keys,
          ...(onlyShared ? { shared: true } : sharedKeys.length > 0 ? { sharedKeys } : {}),
          ...(!onlyShared ? { collections: out.stats.collectionCounts } : {}),
        },
        () => [
          ...keys.map((k) => `key  ${k}`),
          ...sharedKeys.map((k) => `shared  ${k}`),
          ...cols.map((c) => `collection  ${c} (${out.stats.collectionCounts[c] ?? 0})`),
        ],
      );
      return;
    }
    case 'clear': {
      if (!context.bool('yes')) {
        throw new UsageError('pass --yes to clear all saved page data');
      }
      await context.write((notebook) => notebook.writeItemData(page.id, KIND, { clear: true }));
      context.emit({ id: page.id, cleared: true }, () => `Cleared saved data for ${page.title}.`);
      return;
    }
    default:
      throw new UsageError(`unknown page data command “${op}” (get, set, rm, list, clear)`);
  }
}

export const page: Command = {
  name: 'page',
  onNotebook: 'change',
  summary: 'Make pages and change their files',
  usage: [
    'page new <title> [--folder <folder>] [--from <folder on disk>]',
    'page show <page> [<file>]',
    'page write <page> <file> (--text <text>|--file <file>|--file -)',
    'page edit <page> <file> --find <text> --replace <text> [--all]',
    'page rm <page> <file>',
    'page mv <page> <file> <new path>',
    'page check <page>',
    'page data <page> [get <key>|set <key> <json>|rm <key>|list [<collection>] [--csv]|clear --yes]',
  ],
  description: [
    'A page is a small web app kept in the notebook as one item: its HTML, CSS and JavaScript files, shown in Penmoss in a sealed-off frame. Name one by its id, its short id or its title.',
    'new makes one from the blank page, or from the text files of a folder on disk with --from. show lists its files, or prints one. write makes a file hold the text given; edit replaces text that occurs once in it (every time with --all); rm removes a file and mv moves it.',
    'check lists the files the page names but doesn’t have, and the hosts it loads from that its page.json doesn’t ask for.',
  ],
  flags: [
    { name: 'folder', type: 'string', value: 'folder', description: 'The folder (its path or id)' },
    { name: 'from', type: 'string', value: 'folder', description: 'A folder on disk to copy' },
    { name: 'text', type: 'string', value: 'text', description: 'The file’s whole text' },
    {
      name: 'file',
      type: 'string',
      value: 'file',
      description: 'A file with its text (- for stdin)',
    },
    { name: 'find', type: 'string', value: 'text', description: 'The text to replace' },
    { name: 'replace', type: 'string', value: 'text', description: 'What replaces it' },
    { name: 'all', type: 'boolean', description: 'Replace every occurrence' },
    { name: 'csv', type: 'boolean', description: 'Export collection records as CSV' },
    { name: 'shared', type: 'boolean', description: 'Target the shared KV namespace' },
    { name: 'yes', type: 'boolean', description: 'Confirm clearing all saved page data' },
  ],
  examples: [
    'penmoss page new "Garden Dashboard" --folder Garden',
    'penmoss page write "Garden Dashboard" app.js --file app.js',
    'penmoss page edit "Garden Dashboard" index.html --find "<h1>New Page</h1>" --replace "<h1>Garden</h1>"',
    'penmoss page check "Garden Dashboard"',
  ],
  async run(context) {
    const [action, ref, a, b, c, extra] = context.positionals;
    if (action === undefined) throw new UsageError(`missing what to do: ${SUBCOMMANDS.join(', ')}`);
    if (!(SUBCOMMANDS as readonly string[]).includes(action)) {
      throw new UsageError(`unknown page command “${action}” (${SUBCOMMANDS.join(', ')})`);
    }
    const allowed: Record<Subcommand, number> = {
      new: 1,
      show: 2,
      write: 2,
      edit: 2,
      rm: 2,
      mv: 3,
      check: 1,
      data: 4,
    };
    const given = [ref, a, b, c, extra].filter((each) => each !== undefined).length;
    if (given > allowed[action as Subcommand]) {
      throw new UsageError(`too many arguments for page ${action} (quote a title with spaces)`);
    }
    const need = (value: string | undefined, what: string) => {
      if (value === undefined) throw new UsageError(`missing ${what}`);
      return value;
    };
    switch (action as Subcommand) {
      case 'new':
        return make(context, need(ref, 'title'));
      case 'show':
        return show(context, need(ref, 'page'), a);
      case 'write':
        return write(context, need(ref, 'page'), need(a, 'file'));
      case 'edit':
        return edit(context, need(ref, 'page'), need(a, 'file'));
      case 'rm':
        return remove(context, need(ref, 'page'), need(a, 'file'));
      case 'mv':
        return move(context, need(ref, 'page'), need(a, 'file'), need(b, 'new path'));
      case 'check':
        return check(context, need(ref, 'page'));
      case 'data':
        return dataCmd(context, need(ref, 'page'), a, b, c);
    }
  },
};
