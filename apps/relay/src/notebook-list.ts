/**
 * The notebooks a relay serves (PEN-194, R2): the list its owner keeps on the Notebooks page, in
 * the Durable Object's storage beside the App. A notebook reached by a token keeps the token
 * here, never in a page: the page shows its last four characters.
 */
import { refusal } from './answers';
import { placeKey, type NotebookPlace, type Place } from './config';
import { PrefixedBlobs, type Blobs } from './storage';

/** The blob-storage key prefix for a notebook's copy in the Durable Object. */
export const prefixOf = (place: Place) => `copy:${placeKey(place)}/`;

/** An answer, or what went wrong in a sentence: the relay's internal shape. */
export type Answer<T> = T | { readonly problem: string };

export interface StoredNotebook extends Place {
  /** The notebook's own token (a pasted one, or its account's); absent for the App. */
  readonly token?: string;
  /**
   * Its `notebook.json`'s id and name: kept when it was added (A1701), and when its copy first
   * knows them or sees them change (A1706).
   */
  readonly id?: string;
  readonly name?: string;
  /** Its own plugins are on for the relay (PEN-296 T5). */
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

/** Updates the stored notebook list with `id` and `name` for `key` if anything changed. */
export function applyKeepName(blobs: Blobs, key: string, id: string, name: string): boolean {
  const named = namedIn(readNotebookList(blobs), key, id, name);
  if (!named) return false;
  writeNotebookList(blobs, named);
  return true;
}

/**
 * Removes the served notebook at `key` after flushing its pending edits, clearing its cached
 * copy and dropping any active browser writers for it.
 */
export async function removeNotebook(
  blobs: Blobs,
  key: string,
  hooks: {
    readonly flush?: (key: string) => Promise<void>;
    readonly dropWriters: (key: string) => void;
  },
): Promise<Answer<{ name: string }>> {
  const list = readNotebookList(blobs);
  const gone = list.find((each) => placeKey(each) === key);
  if (!gone) return { problem: 'It isn’t served any more.' };
  if (hooks.flush) {
    try {
      await hooks.flush(key);
    } catch (error) {
      return {
        problem: `Its edits couldn’t be pushed, so it stays: ${error instanceof Error ? error.message : String(error)} Try again once GitHub answers.`,
      };
    }
  }
  writeNotebookList(
    blobs,
    list.filter((each) => each !== gone),
  );
  new PrefixedBlobs(blobs, prefixOf(gone)).clear();
  hooks.dropWriters(key);
  return { name: gone.repository };
}

/** Turns a served notebook's own plugins on or off for Claude (PEN-296 T5). */
export function setNotebookPlugins(
  blobs: Blobs,
  key: string,
  on: boolean,
): Answer<{ name: string }> {
  const list = readNotebookList(blobs);
  const notebook = list.find((each) => placeKey(each) === key);
  if (!notebook) return { problem: 'This relay doesn’t serve that notebook.' };
  writeNotebookList(
    blobs,
    list.map((each) => {
      if (each !== notebook) return each;
      if (on) return { ...each, plugins: true as const };
      const rest = { ...each };
      delete rest.plugins;
      return rest;
    }),
  );
  return { name: notebook.repository };
}

/** Replaces a token-backed notebook's token after verifying the new token can read it. */
export async function replaceNotebookToken(
  blobs: Blobs,
  key: string,
  token: string,
  checkAccess: (notebook: StoredNotebook, token: string) => Promise<Answer<readonly string[]>>,
): Promise<Answer<{ name: string }>> {
  const list = readNotebookList(blobs);
  const notebook = list.find((each) => placeKey(each) === key);
  if (!notebook?.token) return { problem: 'It isn’t reached by a token.' };
  if (!token) return { problem: 'Paste the new token.' };
  const checked = await checkAccess(notebook, token);
  if ('problem' in checked) return checked;
  writeNotebookList(
    blobs,
    list.map((each) => (each === notebook ? { ...each, token } : each)),
  );
  return { name: notebook.repository };
}

/** Remove… and Replace Token… from the app in a browser, in the Mac bridge's answers. */
export async function appListCall(
  name: 'removeNotebook' | 'setToken',
  args: readonly unknown[],
  actions: {
    readonly notebooks: () => Promise<
      readonly { readonly key: string; readonly id?: string | null }[]
    >;
    readonly remove: (key: string) => Promise<Answer<{ name: string }>>;
    readonly replaceToken: (key: string, token: string) => Promise<Answer<{ name: string }>>;
  },
): Promise<unknown> {
  const [key, token] = args;
  if (typeof key !== 'string') return null;
  if (name === 'removeNotebook') {
    const id = (await actions.notebooks()).find((each) => each.key === key)?.id ?? key;
    const removed = await actions.remove(key);
    return 'problem' in removed
      ? refusal('relay', removed.problem)
      : { ok: true, value: { notebookId: id } };
  }
  if (typeof token !== 'string' || !token.trim()) {
    return refusal('relay', 'A notebook on this relay needs a token, or the relay’s GitHub App.');
  }
  const replaced = await actions.replaceToken(key, token.trim());
  return 'problem' in replaced ? refusal('relay', replaced.problem) : { ok: true, value: null };
}
