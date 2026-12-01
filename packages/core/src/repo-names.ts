/**
 * Names in Add Notebook (D62, A1621), one set of rules for the Mac and Android: a repository's
 * name as a notebook's, the repository at the end of an address, a new repository's name, and
 * why a new folder's name won't do. Android's `FirstRunFlow.kt` follows the same rules:
 * `RepoNamesContractTest` replays `apps/android/contract/repo-names-v1.json`.
 */

/** `field-notes` → `Field Notes`: a repository's name as a notebook's. */
export function nameFromRepo(name: string): string {
  return name
    .replace(/\.git$/, '')
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(' ')
    .slice(0, 80);
}

/** The repository name at the end of an address (`git@host:me/notes.git` → `notes`). */
export function repoNameOf(address: string): string {
  const path = address.trim().replace(/\/+$/, '');
  const last = path.split(/[/:]/).pop() ?? '';
  return last.replace(/\.git$/, '');
}

/**
 * A new repository's name from the notebook's: kebab case plus `-notes` ("Work Log" gives
 * `work-log-notes`); no name yet gives `notes`.
 */
export function defaultRepoName(notebookName: string): string {
  const kebab = notebookName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return kebab ? `${kebab}-notes`.slice(0, 100) : 'notes';
}

const NOT_A_FOLDER = 'That name is not a folder git takes.';

/** Why a new folder's name won't do (no slashes, no `.` or `..`, no `.git`), or null when it will. */
export function folderNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'Name the folder.';
  if (trimmed.includes('/') || trimmed.includes('\\')) return 'One folder at a time: no slashes.';
  if (trimmed === '.' || trimmed === '..' || trimmed === '.git') return NOT_A_FOLDER;
  if (trimmed.startsWith('.'))
    return 'Folders starting with a dot are hidden: choose another name.';
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(trimmed) || trimmed.length > 100) return NOT_A_FOLDER;
  return null;
}
