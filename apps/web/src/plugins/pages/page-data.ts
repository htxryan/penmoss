/**
 * A page's notebook data on the Mac and the web (PEN-297 T7): what this device holds of the
 * source's notes, answered as `@penmoss/plugins`' PageData says, the same shapes as Android's.
 */
import { queryBase, queryJson } from '@penmoss/core/bases';
import { readBase } from '@penmoss/model/base';
import { versionMarkdown } from '@penmoss/model/markdown';
import { readTitle } from '@penmoss/model/note';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import { pageBaseOf, type PageData, type PageNoteHit } from '@penmoss/plugins';
import { FrameError } from '@penmoss/plugin-runner/host';
import { baseFiles } from '../../bases';
import type { GitSource } from '../../sources';

/** A note's document as this device holds it, for one read, then thrown away. */
async function withDoc<T>(
  source: GitSource,
  id: string,
  read: (doc: ReturnType<typeof createYjs14Replica>['doc']) => T,
): Promise<T> {
  const state = await source.notes.stateOf(id);
  if (!state) throw new FrameError('not_found', 'This device doesn’t have that note.');
  const replica = createYjs14Replica();
  try {
    replica.applyUpdate(state);
    return read(replica.doc);
  } finally {
    replica.destroy();
  }
}

/** Each Select's options in order, for sorting and grouping as a base's page does. */
function optionOrder(source: GitSource): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = {};
  const schema = source.workspace.getState().snapshot.propertySchema ?? {};
  for (const [name, entry] of Object.entries(schema)) {
    if (entry.type === 'select' || entry.type === 'multiselect') {
      out[name] = (entry.options ?? []).map((option) => option.value);
    }
  }
  return out;
}

/** The words of `query`, lower case. */
function words(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

export function webPageData(source: GitSource): PageData {
  return {
    queryBase: async (id, view) => {
      if (source.notes.kindOf(id) !== 'base') {
        throw new FrameError('not_found', 'There’s no base with that id here.');
      }
      const [title, base] = await withDoc(
        source,
        id,
        (doc) => [readTitle(doc), readBase(doc)] as const,
      );
      if (!base) throw new FrameError('not_found', 'That base can’t be read.');
      const files = baseFiles(
        source.notes,
        source.workspace.getState().snapshot,
        source.workspace.doc,
      );
      const result = queryBase({
        base,
        ...(view !== undefined ? { view } : {}),
        files,
        this: null,
        options: optionOrder(source),
      });
      if (!result) throw new FrameError('not_found', 'That base has no views.');
      const titles = new Map(source.notes.list().map((entry) => [entry.id, entry.title] as const));
      const json = queryJson(result);
      return pageBaseOf({
        ...json,
        base: { id, title },
        rows: json.rows.map((row) => ({ ...row, title: titles.get(row.id) ?? '' })),
      });
    },
    searchNotes: async (query, limit) => {
      const wanted = words(query);
      if (wanted.length === 0) return [];
      const entries = new Map(source.notes.list().map((entry) => [entry.id, entry] as const));
      const hits: (PageNoteHit & { rank: number; at: number })[] = [];
      for (const note of await (source.notes.heldTexts() ?? source.notes.localTexts())) {
        const entry = entries.get(note.noteId);
        const title = entry?.title ?? note.title ?? '';
        const haystack =
          `${title}\n${note.text ?? ''}\n${(entry?.tags ?? []).join(' ')}`.toLowerCase();
        if (!wanted.every((word) => haystack.includes(word))) continue;
        const inTitle = wanted.filter((word) => title.toLowerCase().includes(word)).length;
        hits.push({
          id: note.noteId,
          title,
          excerpt: entry?.excerpt ?? '',
          rank: inTitle,
          at: entry?.updatedAt ?? 0,
        });
      }
      hits.sort((a, b) => b.rank - a.rank || b.at - a.at);
      return hits.slice(0, limit).map(({ id, title, excerpt }) => ({ id, title, excerpt }));
    },
    readNote: async (id) => {
      const entry = source.notes.list().find((each) => each.id === id);
      return withDoc(source, id, (doc) => ({
        id,
        title: readTitle(doc),
        tags: entry?.tags ?? [],
        markdown: versionMarkdown(doc),
      }));
    },
    listTags: () => {
      const counts = new Map<string, number>();
      for (const entry of source.notes.list()) {
        for (const tag of entry.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
      return Promise.resolve(
        [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([tag, count]) => ({ tag, count })),
      );
    },
    onChange: (listener) => source.notes.subscribe(listener),
  };
}
