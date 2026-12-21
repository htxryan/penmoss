/**
 * `folder ls`, `new`, `rm`, `rename`, `mv` and `sort`: listing and changing folders (T42 item 11,
 * A567; one group, B9, A1958), attributed to the clone's writer, through the notebook's folder
 * routes.
 */
import { ulid } from '@penmoss/core/ids';
import { counted } from '@penmoss/core/words';
import type { LocalFolder } from '@penmoss/git-notebook/local';
import { UsageError } from '../args';
import { group, type Command, type Context } from '../command';
import { ApiError, CliError, EXIT } from '../errors';
import { listFolder, resolveFolder, type FolderListing } from '../refs';

const FOLDER_HELP =
  'A folder is its path from the top (Projects/Garden, ignoring case), its id, or / for the top level.';

/** The path's folders, top first; blank segments (a leading or doubled /) are dropped. */
function segments(path: string): string[] {
  return path
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** The listing of `path`, or null when no such folder exists. */
async function folderAt(context: Context, path: string): Promise<FolderListing | null> {
  try {
    return await listFolder(context, path);
  } catch (error) {
    if (
      (error instanceof ApiError || error instanceof CliError) &&
      error.code === 'folder_not_found'
    ) {
      return null;
    }
    throw error;
  }
}

/** A folder by path or id; the top level is no folder to change. */
async function changeable(context: Context, ref: string): Promise<string> {
  const id = await resolveFolder(context, ref);
  if (id === null) throw new UsageError('the top level is not a folder to change');
  return id;
}

const SORT_MODES = ['manual', 'alpha', 'modified'] as const;

/** Every folder under `ref` (the top level when absent), each before its subfolders, in app order. */
async function listFolders(context: Context): Promise<void> {
  const [ref] = context.args(['folder'], 1);
  const start = await listFolder(context, ref);
  const out: Array<FolderListing['folders'][number]> = [];
  const walk = async (folders: FolderListing['folders']) => {
    for (const each of folders) {
      out.push(each);
      const inside = await context.read((notebook) =>
        notebook.listFolder({ folderId: each.id }, 0),
      );
      await walk(inside.folders);
    }
  };
  await walk(start.folders);
  const where = start.folder ? start.folder.path : 'The top level';
  context.emit({ folder: start.folder, folders: out }, () =>
    out.length > 0
      ? out.map((each) => `${each.id.padEnd(26)}  ${each.path}/`)
      : `${where} has no folders.`,
  );
}

async function makeFolder(context: Context): Promise<void> {
  const [path] = context.args(['path']);
  const parts = segments(path!);
  if (parts.length === 0) throw new UsageError('path names no folder');
  const parents = context.bool('parents');
  // The deepest folder along the path that exists already, looked for from the deepest up:
  // a token scoped to a nested folder cannot see the folders above its own (T42 review S6).
  let found = 0;
  let parentId: string | null = null;
  let last: FolderListing | null = null;
  for (let depth = parts.length; depth >= 1; depth--) {
    const listing = await folderAt(context, parts.slice(0, depth).join('/'));
    if (!listing?.folder) continue;
    found = depth;
    parentId = listing.folder.id;
    last = listing;
    break;
  }
  if (found === parts.length) {
    if (!parents) {
      throw new CliError(
        EXIT.REFUSED,
        `The folder ${last!.folder!.path} exists already.`,
        'folder_exists',
        { id: parentId },
        ['Pass -p to accept a folder that is already there.'],
      );
    }
    context.emit(
      { id: parentId, path: last!.folder!.path, created: [] },
      () => `${last!.folder!.path} exists already.`,
    );
    return;
  }
  if (found < parts.length - 1 && !parents) {
    const missing = parts.slice(0, found + 1).join('/');
    throw new CliError(EXIT.NOT_FOUND, `No folder “${missing}”.`, 'folder_not_found', undefined, [
      'Pass -p to make the missing folders too, or see penmoss ls.',
    ]);
  }
  const created: LocalFolder[] = [];
  for (const name of parts.slice(found)) {
    const under = parentId;
    const reply: LocalFolder = await context.write(
      (notebook) =>
        // The folder's id is made here, as the apps make theirs.
        // reuseName: a folder of that name made since the walk (another mkdir -p) is the answer.
        notebook.createFolder({ id: ulid(), name, parentId: under, reuseName: parents }).folder,
    );
    created.push(reply);
    parentId = reply.id;
  }
  const path_ = parts.join('/');
  context.emit(
    { id: parentId, path: path_, created: created.map((folder) => folder.id) },
    () => `Made ${path_}.`,
  );
}

async function deleteFolder(context: Context): Promise<void> {
  const [ref] = context.args(['folder']);
  const id = await changeable(context, ref!);
  const reply = await context.write((notebook) => notebook.deleteFolder(id));
  context.emit(reply, () =>
    reply.deleted
      ? `Moved ${ref} to Trash; its notes moved up. You can restore it, with its subfolders and notes, from the notebook’s Trash in the apps.`
      : `${ref} was already gone.`,
  );
}

async function renameFolder(context: Context): Promise<void> {
  const [ref, name] = context.args(['folder', 'name']);
  if (!name!.trim() || name!.includes('/')) {
    throw new UsageError('name must be one folder’s name, without /');
  }
  const id = await changeable(context, ref!);
  const listing = await listFolder(context, id);
  const reply = await context.write((notebook) =>
    notebook.patchFolder(id, { name: name!.trim(), expectedName: listing.folder?.name ?? '' }),
  );
  context.emit(reply, () => `Renamed ${ref} to ${reply.name}.`);
}

async function sortFolder(context: Context): Promise<void> {
  const [ref, mode] = context.args(['folder', 'order']);
  if (!(SORT_MODES as readonly string[]).includes(mode!)) {
    throw new UsageError(`order must be one of ${SORT_MODES.join(', ')}`);
  }
  const id = await resolveFolder(context, ref!);
  const sortMode = mode as (typeof SORT_MODES)[number];
  const reply = await context.write((notebook) =>
    id === null ? notebook.patchRoot(sortMode) : notebook.patchFolder(id, { sortMode }),
  );
  context.emit({ folderId: id, sortMode: reply.sortMode }, () => `${ref} sorts ${reply.sortMode}.`);
}

async function moveFolder(context: Context): Promise<void> {
  const [ref, folderRef] = context.args(['folder', 'to']);
  const id = await changeable(context, ref!);
  const parentId = await resolveFolder(context, folderRef!);
  const reply = await context.write((notebook) =>
    notebook.patchFolder(id, { changeParent: true, parentId }),
  );
  context.emit(
    { id: reply.id, parentId: reply.parentId },
    () => `Moved ${ref} to ${parentId === null ? 'the top level' : folderRef!}.`,
  );
}

async function copyFolderCmd(context: Context): Promise<void> {
  const [ref, folderRef] = context.args(['folder', 'to'], 1);
  const id = await changeable(context, ref!);
  const parentId = folderRef === undefined ? null : await resolveFolder(context, folderRef);
  const copied = await context.write((notebook) =>
    notebook.copyItems({ folders: [id] }, parentId, { tags: !context.bool('no-tags') }),
  );
  const copyId = copied.folders[id]!;
  const noteCount = Object.keys(copied.notes).length;
  const folderCount = Object.keys(copied.folders).length;
  context.emit(
    {
      id: copyId,
      copiedFromId: id,
      folderId: parentId,
      notes: noteCount,
      folders: folderCount,
      ...(copied.missingFiles > 0 ? { missingFiles: copied.missingFiles } : {}),
    },
    () =>
      `Copied ${ref} to ${parentId === null ? 'the top level' : folderRef!} (${copyId}, ${counted(noteCount, 'note')}, ${counted(folderCount, 'folder')}).`,
  );
}

/** Folders (B9): one group, as notes' own verbs are top-level (`mv`, `cp`, `rename`, `trash`). */
export const folder: Command = group({
  name: 'folder',
  onNotebook: true,
  summary: 'List, make, delete, rename, move, copy and sort folders',
  usage: [
    'folder ls [<folder>]',
    'folder new [-p] <path>',
    'folder rm <folder>',
    'folder rename <folder> <name>',
    'folder mv <folder> <to>',
    'folder cp <folder> [<to>] [--no-tags]',
    'folder sort <folder> <manual|alpha|modified>',
  ],
  description: [
    'ls lists every folder by its path, each before its subfolders: all of them, or those inside a folder.',
    'new makes the folder at path, e.g. Projects/Garden: its parent must exist. With -p the missing folders along the path are made too, and a folder that is already there is fine. Names match ignoring case.',
    'rm deletes the folder and its subfolders. No note is deleted: their notes move up to the folder’s parent. The folder goes to the notebook’s Trash, where you can restore it with its subfolders and notes; for a clone added with --agent the change is also in the notebook’s Agent activity in the Mac and Android apps, with an Undo. Deleting a folder that is already gone is fine.',
    'rename renames it; its notes and subfolders stay in it. If someone renamed it since this command looked it up, nothing changes and it says so (exit 5). mv moves it, with everything in it, into another folder (/ for the top level); a folder cannot move into itself or one of its subfolders. cp copies it, with its subfolders and live notes, into another folder (or the top level if omitted); --no-tags leaves note tags behind.',
    'sort sets how the apps list a folder’s notes and subfolders: manual (your order), alpha (A–Z) or modified (latest first). / is the top level.',
    FOLDER_HELP,
  ],
  flags: [
    {
      name: 'parents',
      short: 'p',
      type: 'boolean',
      description: 'With new: make the missing folders along the path; no error if it exists',
    },
    {
      name: 'no-tags',
      type: 'boolean',
      description: 'With cp: leave the copied notes’ tags behind',
    },
  ],
  examples: [
    'penmoss folder ls',
    'penmoss folder ls Projects',
    'penmoss folder new -p Projects/2027/Garden',
    'penmoss folder rename Projects/Garden "Garden 2027"',
    'penmoss folder mv Projects/Garden Archive',
    'penmoss folder cp Projects/Garden Archive',
    'penmoss folder sort Projects alpha',
    'penmoss folder rm Projects/Old',
  ],
  subcommands: [
    { name: 'ls', run: listFolders },
    { name: 'new', aliases: ['mkdir'], changes: true, run: makeFolder },
    { name: 'rm', aliases: ['rmdir', 'remove'], changes: true, run: deleteFolder },
    { name: 'rename', changes: true, run: renameFolder },
    { name: 'mv', changes: true, run: moveFolder },
    { name: 'cp', aliases: ['copy'], changes: true, run: copyFolderCmd },
    { name: 'sort', changes: true, run: sortFolder },
  ],
});
