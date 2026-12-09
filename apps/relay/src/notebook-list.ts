/**
 * The notebooks a relay serves (PEN-194, R2): the list its owner keeps on the Notebooks page, in
 * the Durable Object's storage beside the App. A notebook reached by a token keeps the token
 * here, never in a page: the page shows its last four characters.
 */
import { placeKey, type NotebookPlace, type Place } from './config';
import type { Blobs } from './storage';

export interface StoredNotebook extends Place {
  /** The notebook's own token (a pasted one, or its account's); absent for the App. */
  readonly token?: string;
  /**
   * Its `notebook.json`'s id and name: kept when it was added (A1701), and when its copy first
   * knows them or sees them change (A1706).
   */
  readonly id?: string;
  readonly name?: string;
  /** Its own plug-ins are on for the relay (PEN-296 T5). */
  readonly plugins?: true;
}

const KEY = 'settings:notebooks';

export function readNotebookList(blobs: Blobs): StoredNotebook[] {
  const bytes = blobs.get(KEY);
  return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as StoredNotebook[]) : [];
}

export function writeNotebookList(blobs: Blobs, list: readonly StoredNotebook[]): void {
  blobs.put(KEY, new TextEncoder().encode(JSON.stringify(list)));
}

export const placesOf = (list: readonly StoredNotebook[]): NotebookPlace[] =>
  list.map((each) => ({
    repository: each.repository,
    branch: each.branch,
    root: each.root,
    access: each.token ? { kind: 'token', token: each.token } : { kind: 'app' },
    ...(each.id ? { id: each.id } : {}),
    ...(each.name ? { name: each.name } : {}),
    ...(each.plugins ? { plugins: true as const } : {}),
  }));

/**
 * The list with the notebook at `key` given its `notebook.json` id and name (A1706), or null when
 * it has them already or isn't in the list.
 */
export function namedIn(
  list: readonly StoredNotebook[],
  key: string,
  id: string,
  name: string,
): StoredNotebook[] | null {
  const at = list.findIndex((each) => placeKey(each) === key);
  const found = list[at];
  if (!found || (found.id === id && found.name === name)) return null;
  return list.map((each, i) => (i === at ? { ...each, id, name } : each));
}
