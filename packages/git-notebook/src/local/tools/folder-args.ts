/**
 * `folderId` means one thing in every tool (T19 of PEN-219, A1746): the folder a note or folder is
 * in or goes to. The folder tools name the folder they act on `id`, as the note tools name their
 * note, and its new place `folderId`. Until the next stable release they still take what they took
 * before (`folderId` for the folder itself, `parentId`, `parentPath`, `expectedParentId`), and a
 * call in those words is answered in them too.
 */

/** The folder tools whose arguments changed, and what each old argument is now. */
const OLD_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  create_folder: { parentId: 'folderId', parentPath: 'folderPath' },
  rename_folder: { folderId: 'id' },
  move_folder: { folderId: 'id', parentId: 'folderId', expectedParentId: 'expectedFolderId' },
  copy_folder: { folderId: 'id', parentId: 'folderId' },
  delete_folder: { folderId: 'id' },
};

/** Set on arguments that came in the old words: the answer uses them too. */
export const OLD_FOLDER_WORDS = Symbol('old folder words');

/**
 * The arguments in today's words. A call in the old words is told apart by what it names: a
 * folder tool's own folder is `id` now, so one without `id` (or create_folder's with `parentId`
 * or `parentPath`) is in the old words, which mix with no new ones.
 */
export function folderArguments(
  tool: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const words = OLD_WORDS[tool];
  if (!words) return args;
  const old =
    tool === 'create_folder'
      ? Object.hasOwn(args, 'parentId') || Object.hasOwn(args, 'parentPath')
      : !Object.hasOwn(args, 'id') && Object.hasOwn(args, 'folderId');
  if (!old) return args;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) next[words[key] ?? key] = value;
  return Object.assign(next, { [OLD_FOLDER_WORDS]: true });
}

/** Whether `args` came in the old words. */
export function inOldWords(args: Record<string, unknown>): boolean {
  return (args as { [OLD_FOLDER_WORDS]?: boolean })[OLD_FOLDER_WORDS] === true;
}

/**
 * Where a copied or moved folder went: its copy's `id` and the `folderId` it is in now, or in
 * the old words, `folderId` for the copy and `parentId` for where it is.
 */
export function placedFolder(
  args: Record<string, unknown>,
  copy: string | undefined,
  place: string | null,
): Record<string, unknown> {
  return inOldWords(args) ? { folderId: copy, parentId: place } : { id: copy, folderId: place };
}
