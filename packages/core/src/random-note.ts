/**
 * Open Random Note (PEN-373): one note picked at random from those a person asked for (the
 * notebook, a folder and its subfolders, or a tag and the tags under it), never the one open when
 * there is another. The same on every client and for agents' `random_note`.
 */

/** A note as the random pick sees it. */
export interface RandomCandidate {
  readonly id: string;
  readonly folderId: string | null;
  readonly tags: readonly string[];
}

/** Every folder under `folderId`, and it. */
export function folderAndBelow(
  folderId: string,
  folders: readonly { readonly id: string; readonly parentId: string | null }[],
): Set<string> {
  const out = new Set([folderId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const folder of folders) {
      if (folder.parentId && out.has(folder.parentId) && !out.has(folder.id)) {
        out.add(folder.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Whether a note's tags hold `tag` or one under it (`work` holds `work/meetings`), ignoring case. */
export function hasTagOrBelow(tags: readonly string[], tag: string): boolean {
  const wanted = tag.replace(/^#/, '').toLowerCase();
  return tags.some((each) => {
    const name = each.toLowerCase();
    return name === wanted || name.startsWith(`${wanted}/`);
  });
}

/**
 * A note picked at random: from the candidates in `folders` (when given) with `tag` (when
 * given), never `except` while another is there. Null when none is.
 */
export function pickRandomNote(
  candidates: readonly RandomCandidate[],
  filter: {
    readonly except?: string | null;
    readonly folders?: ReadonlySet<string> | null;
    readonly tag?: string | null;
  } = {},
  random: () => number = Math.random,
): string | null {
  const matching = candidates.filter(
    (note) =>
      (!filter.folders || (note.folderId !== null && filter.folders.has(note.folderId))) &&
      (!filter.tag || hasTagOrBelow(note.tags, filter.tag)),
  );
  const others = matching.filter((note) => note.id !== filter.except);
  const pool = others.length > 0 ? others : matching;
  if (pool.length === 0) return null;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!.id;
}
