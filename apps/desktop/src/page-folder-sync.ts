/**
 * Opening a page's folder again (PEN-334): what to do with each file, from the page's files, the
 * folder's, and the record of both as they were when the two were last in step (the folder's
 * `.penmoss-sync.json`). Each is a map of path to the file's hash.
 *
 * - Changed in the folder only, while Penmoss was closed: the folder's goes into the page.
 * - Changed in the page only, or in neither: the page's is written to the folder.
 * - Changed in both: the page's wins, and the folder's is kept beside it, hidden, so nothing saved
 *   is lost.
 * - Made in the folder: it goes into the page. Removed from the folder, unchanged in the page: it
 *   is removed from the page.
 */
/** The terminals Launch Claude Code knows how to start in a folder with a command. */
export const TERMINALS = [
  { id: 'terminal', name: 'Terminal', bundle: 'Utilities/Terminal.app' },
  { id: 'iterm', name: 'iTerm', bundle: 'iTerm.app' },
  { id: 'ghostty', name: 'Ghostty', bundle: 'Ghostty.app' },
  { id: 'wezterm', name: 'WezTerm', bundle: 'WezTerm.app' },
  { id: 'kitty', name: 'kitty', bundle: 'kitty.app' },
  { id: 'alacritty', name: 'Alacritty', bundle: 'Alacritty.app' },
] as const;

export type TerminalId = (typeof TERMINALS)[number]['id'];

export interface Reconciled {
  /** Paths whose folder copy goes into the page (null hash: removed from it). */
  readonly toPage: readonly string[];
  /** Paths whose folder copy is kept aside before the page's is written. */
  readonly keepAside: readonly string[];
  /** Paths the page's copy is written to in the folder. */
  readonly fromPage: readonly string[];
  /** Paths removed from the folder: the page doesn't have them. */
  readonly removeFromFolder: readonly string[];
}

export function reconcile(
  page: ReadonlyMap<string, string>,
  folder: ReadonlyMap<string, string>,
  last: ReadonlyMap<string, string>,
): Reconciled {
  const toPage: string[] = [];
  const keepAside: string[] = [];
  const fromPage: string[] = [];
  const removeFromFolder: string[] = [];
  const paths = new Set([...page.keys(), ...folder.keys(), ...last.keys()]);
  for (const path of [...paths].sort()) {
    const inPage = page.get(path);
    const inFolder = folder.get(path);
    const before = last.get(path);
    const folderChanged = inFolder !== before;
    const pageChanged = inPage !== before;
    if (inFolder === inPage) continue;
    if (folderChanged && !pageChanged && last.size > 0) {
      toPage.push(path);
      continue;
    }
    if (inFolder !== undefined && folderChanged && pageChanged && last.size > 0) {
      keepAside.push(path);
    }
    if (inPage === undefined) removeFromFolder.push(path);
    else fromPage.push(path);
  }
  return { toPage, keepAside, fromPage, removeFromFolder };
}

/** Where a folder copy kept aside goes: beside it, hidden, so it stays in the folder only. */
export function asideName(path: string, now: Date): string {
  const at = path.lastIndexOf('/');
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  return `${path.slice(0, at + 1)}.${path.slice(at + 1)}.mine-${stamp}`;
}
