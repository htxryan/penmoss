/**
 * A folder asked to be shown in the sidebar's tree (PEN-370: a folder bookmark in Quick Access):
 * the tree that holds it opens it and its parents, scrolls to its row and focuses it.
 */
let asked: { readonly folderId: string; readonly at: number } | null = null;
const listeners = new Set<() => void>();

/** Asks the sidebar to show `folderId`. */
export function revealFolder(folderId: string): void {
  asked = { folderId, at: Date.now() };
  for (const listener of listeners) listener();
}

/** The folder last asked for, until a tree takes it. */
export function revealedFolder(): { readonly folderId: string; readonly at: number } | null {
  return asked;
}

/** A tree took the request (it holds the folder). */
export function tookFolder(folderId: string): void {
  if (asked?.folderId === folderId) asked = null;
}

export function subscribeRevealFolder(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
