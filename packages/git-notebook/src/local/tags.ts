/**
 * A git notebook's tags on this device: counts, descriptions (PEN-68), the notes with a tag, and
 * renaming or deleting one in every note at once (A125).
 */
import type { TagPromptNote } from '@penmoss/core/ai-description';
import { describeTags, normaliseTag, tagMatches, type DescribedTag } from '@penmoss/core/tags';
import {
  changeTagInDoc,
  setFrontmatterTag,
  describedAfter,
  revertTagEdit,
  type TagChange,
  type TagEditLog,
} from '@penmoss/model/tags';
import { readTagDescriptions, setTagDescription } from '@penmoss/model/workspace';
import { LocalError, type NoteCatalog } from './catalog';
import type { LocalNoteWrites } from './note-writes';

/** The most notes one tag listing returns. */
const MAX_LISTED = 200;

/** How many of the app's tag changes keep their Undo (the latest; the toast offers it briefly). */
const UNDOS_KEPT = 20;

/** What one of the app's tag changes did, enough to undo it: each note's logs and the descriptions before. */
interface DoneTagChange {
  readonly logs: ReadonlyMap<string, readonly TagEditLog[]>;
  readonly descriptions: Readonly<Record<string, string>>;
}

export class LocalTags {
  /** The app's latest tag changes, by their undo id, oldest first. */
  private readonly done = new Map<string, DoneTagChange>();
  private undoCount = 0;

  constructor(
    private readonly notes: NoteCatalog,
    private readonly writes: LocalNoteWrites,
  ) {}

  tags(): { tags: Array<{ name: string; notes: number; description?: string }> } {
    const counts = new Map<string, number>();
    for (const note of this.notes.live())
      for (const tag of note.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    const descriptions = readTagDescriptions(this.notes.workspace);
    return {
      tags: [...counts]
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([name, notes]) => {
          const description = descriptions[name]?.trim();
          return { name, notes, ...(description ? { description } : {}) };
        }),
    };
  }

  /**
   * Every live note as a tag's AI description reads it (A1677), newest first: its title, tags,
   * description and text, for core's `tagPrompt`.
   */
  promptNotes(): TagPromptNote[] {
    return this.notes
      .live()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((note) => ({
        title: note.title,
        tags: note.tags,
        description: note.agentDescription,
        text: note.text,
      }));
  }

  describeTags(wanted?: readonly string[]): { tags: DescribedTag[] } {
    let names: string[] | undefined;
    if (wanted !== undefined) {
      names = [];
      for (const raw of wanted) {
        const name = normaliseTag(raw);
        if (!name) throw new LocalError(400, 'invalid_request', `Not a valid tag: ${raw}`);
        names.push(name);
      }
    }
    return {
      tags: describeTags(
        this.notes.live().map((note) => note.tags),
        readTagDescriptions(this.notes.workspace),
        names,
      ),
    };
  }

  tagged(tag: string, limit = MAX_LISTED) {
    const name = normaliseTag(tag);
    if (!name) throw new LocalError(400, 'invalid_request', 'Not a valid tag');
    const notes = this.notes
      .live()
      .filter((note) => note.tags.some((each) => tagMatches(each, name)))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return {
      tag: name,
      notes: notes
        .slice(0, limit)
        .map((note) => ({ id: note.id, title: note.title, updatedAt: note.updatedAt })),
      ...(notes.length > limit ? { truncated: true } : {}),
    };
  }

  renameTag(input: { readonly from: string; readonly to: string; readonly merge?: boolean }) {
    const from = normaliseTag(input.from);
    const to = normaliseTag(input.to);
    if (!from || !to) throw new LocalError(400, 'invalid_request', 'Not a valid tag');
    if (from === to) throw new LocalError(400, 'invalid_request', 'The tag already has that name');
    const all = this.taggable();
    const has = (name: string) =>
      all.some((note) => note.tags.some((tag) => tagMatches(tag, name)));
    if (has(to) && !input.merge) {
      throw new LocalError(409, 'tag_exists', `#${to} exists already; pass merge to merge the two`);
    }
    const notes = all
      .filter((note) => note.tags.some((tag) => tagMatches(tag, from)))
      .map((n) => n.id);
    for (const id of notes) this.writes.edit(id, { op: 'rename-tag', from, to }, null);
    this.moveDescriptions([{ from, to }]);
    return { from, to, notes };
  }

  deleteTag(input: { readonly tag: string }) {
    const tag = normaliseTag(input.tag);
    if (!tag) throw new LocalError(400, 'invalid_request', 'Not a valid tag');
    const notes = this.taggable()
      .filter((note) => note.tags.some((each) => tagMatches(each, tag)))
      .map((n) => n.id);
    for (const id of notes) this.writes.edit(id, { op: 'delete-tag', tag }, null);
    this.moveDescriptions([{ from: tag, to: null }]);
    return { tag, notes };
  }

  /**
   * The app's tag changes (Android's Tags screen, as the Mac's Tags page, A1508): renames, merges
   * (a rename to a tag that exists) and deletes (`to` null), with the tags nested under each, in
   * every note that has it, Trash included. The descriptions move as the Mac's do. Returns the
   * notes changed, the descriptions as they are now for each tag it touched ('' for none), and an
   * undo id for `undoTagChange`, kept while this notebook is open.
   */
  changeTags(changes: readonly TagChange[]): {
    notes: string[];
    descriptions: Record<string, string>;
    undo: string;
  } {
    const valid = changes.map((change) => {
      const from = normaliseTag(change.from);
      const to = change.to === null ? null : normaliseTag(change.to);
      if (!from || to === '' || (change.to !== null && !to)) {
        throw new LocalError(400, 'invalid_request', 'Not a valid tag');
      }
      if (to !== null && (to === from || to.startsWith(`${from}/`))) {
        throw new LocalError(400, 'invalid_request', `#${from} cannot move inside itself`);
      }
      return { from, to, ...(change.nested === false ? { nested: false } : {}) };
    });
    const workspace = this.notes.workspace;
    const before = readTagDescriptions(workspace);
    const logs = new Map<string, TagEditLog[]>();
    for (const change of valid) {
      for (const note of this.taggable()) {
        if (!note.tags.some((tag) => tagMatches(tag, change.from))) continue;
        const { doc } = this.notes.require(note.id);
        const log = changeTagInDoc(doc, change);
        if (!log) continue;
        const kept = logs.get(note.id);
        if (kept) kept.push(log);
        else logs.set(note.id, [log]);
      }
    }
    const moved = describedAfter(before, valid);
    for (const [tag, text] of Object.entries(moved)) setTagDescription(workspace, tag, text);
    const undo = String(++this.undoCount);
    this.done.set(undo, {
      logs,
      descriptions: Object.fromEntries(Object.keys(moved).map((tag) => [tag, before[tag] ?? ''])),
    });
    while (this.done.size > UNDOS_KEPT) this.done.delete(this.done.keys().next().value!);
    return { notes: [...logs.keys()], descriptions: moved, undo };
  }

  /**
   * Add Tag… and Remove Tag… on notes or a folder's notes (PEN-311 item 1), as the Mac's sidebar
   * does them: added to the frontmatter of each note without it, or removed from each note that
   * has it, where it is written too. A note gone or not held is left out. Returns those changed.
   */
  tagNotes(ids: readonly string[], raw: string, add: boolean): { notes: string[] } {
    const tag = normaliseTag(raw);
    if (!tag) throw new LocalError(400, 'invalid_request', 'Not a valid tag');
    const notes: string[] = [];
    for (const id of new Set(ids)) {
      let found: ReturnType<NoteCatalog['require']>;
      try {
        found = this.notes.require(id);
      } catch (error) {
        if (error instanceof LocalError) continue;
        throw error;
      }
      const has = found.info.tags.includes(tag);
      if (has === add) continue;
      if (add) setFrontmatterTag(found.doc, tag, true);
      else changeTagInDoc(found.doc, { from: tag, to: null, nested: false });
      notes.push(id);
    }
    return { notes };
  }

  /**
   * Undo for `changeTags` (the Mac's toast Undo): each note's changes put back, the latest first,
   * where its text is still as the change left it, and the descriptions as they were. Returns the
   * notes it changed and the descriptions put back; refused once the undo is gone.
   */
  undoTagChange(undo: string): { notes: string[]; descriptions: Record<string, string> } {
    const done = this.done.get(undo);
    if (!done) throw new LocalError(404, 'not_found', 'That change can no longer be undone');
    this.done.delete(undo);
    const notes: string[] = [];
    for (const [id, logs] of done.logs) {
      const doc = this.notesDoc(id);
      if (!doc) continue;
      let reverted = false;
      for (const log of [...logs].reverse()) reverted = revertTagEdit(doc, log) || reverted;
      if (reverted) notes.push(id);
    }
    const workspace = this.notes.workspace;
    for (const [tag, text] of Object.entries(done.descriptions)) {
      setTagDescription(workspace, tag, text);
    }
    return { notes, descriptions: { ...done.descriptions } };
  }

  /** Sets or clears (when blank) a tag's description in WorkspaceDoc (PEN-68, A1677). */
  setTagDescription(tag: string, description: string): { tag: string; description: string | null } {
    const norm = normaliseTag(tag);
    if (!norm) throw new LocalError(400, 'invalid_request', 'Not a valid tag');
    const workspace = this.notes.workspace;
    setTagDescription(workspace, norm, description);
    return { tag: norm, description: readTagDescriptions(workspace)[norm] ?? null };
  }

  /** Everything that may have a tag, in Trash or not: bases and pages too, as on the Mac. */
  private taggable() {
    return this.notes.all({ bases: true, items: true });
  }

  /** A note's document, or null when it is gone (deleted for good since). */
  private notesDoc(id: string) {
    try {
      return this.notes.require(id).doc;
    } catch {
      return null;
    }
  }

  /**
   * The descriptions follow a change as the Tags page moves them (`describedAfter`): a renamed
   * tag's goes with it unless the new name has its own, and a deleted tag's goes, nested ones too.
   */
  private moveDescriptions(changes: readonly TagChange[]): void {
    const workspace = this.notes.workspace;
    const moved = describedAfter(readTagDescriptions(workspace), changes);
    for (const [tag, text] of Object.entries(moved)) setTagDescription(workspace, tag, text);
  }
}
