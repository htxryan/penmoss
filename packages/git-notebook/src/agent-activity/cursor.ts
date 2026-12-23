/**
 * Incremental workspace commit cursor (#174 merge check): reads only writer blobs that changed
 * between commits and applies their grown deltas forward through a single `SerialQueue`.
 */
import * as Y from '@y/y';
import type { Layout } from '../layout';
import { SerialQueue } from '../serial-queue';
import { GitTransportError, type GitTransport } from '../transport';
import { contentIds, grownBy } from '../yjs';
import { readingOf, type Reading } from './diff';

/** One writer's file, an update, with its content ids. */
interface Part {
  readonly bytes: Uint8Array;
  readonly ids: Y.ContentIds;
}

/**
 * The workspace at one commit, kept to read the next one from (#174 merge check): the files
 * under `workspace/` by blob id, the updates among them, and the document they make.
 */
interface Cursor {
  readonly commit: string;
  readonly doc: Y.Doc;
  readonly oids: ReadonlyMap<string, string>;
  readonly parts: ReadonlyMap<string, Part>;
  readonly reading: Reading;
}

/**
 * What the files `now` add to the files `was` (#174 merge check): for each changed one only what
 * it gained, for each new one all of it. Null when one lost something or is gone (a purge took a
 * file out, or `now` is an older commit's): the workspace is then made again from every file.
 */
function addedSince(
  was: ReadonlyMap<string, Part>,
  now: ReadonlyMap<string, Part>,
): Uint8Array[] | null {
  const added: Uint8Array[] = [];
  for (const [path, before] of was) {
    const after = now.get(path);
    if (after === before) continue;
    const grown = after ? grownBy(after.bytes, after.ids, before.ids) : null;
    if (!grown) return null;
    added.push(grown);
  }
  for (const [path, part] of now) if (!was.has(path)) added.push(part.bytes);
  return added;
}

export class WorkspaceCursor {
  private cursor: Cursor | null = null;
  /** The cursor's moves, one at a time: two lists at once never interleave on its document. */
  private readonly queue = new SerialQueue();

  constructor(
    private readonly transport: Pick<GitTransport, 'list' | 'read' | 'readDir'>,
    private readonly layout: Layout,
  ) {}

  /** A commit's workspace, read once for this list. */
  async readingAt(commit: string | null, readings: Map<string, Reading>): Promise<Reading> {
    const key = commit ?? '';
    const known = readings.get(key);
    if (known) return known;
    let reading: Reading;
    if (commit === null) {
      const doc = new Y.Doc();
      reading = readingOf(doc);
      doc.destroy();
    } else {
      reading = await this.queue.run(() => this.moveTo(commit));
    }
    readings.set(key, reading);
    return reading;
  }

  /** The files under `dir` at `commit`; of a commit too big to list, only that directory's. */
  private async filesIn(commit: string, dir: string): Promise<Map<string, string>> {
    try {
      return new Map(
        [...(await this.transport.list(commit))].filter(([path]) => path.startsWith(dir)),
      );
    } catch (error) {
      const { transport } = this;
      if (!(error instanceof GitTransportError) || error.code !== 'unlisted') throw error;
      if (!transport.readDir) throw error;
      return new Map((await transport.readDir([commit], dir)).files.get(commit));
    }
  }

  /**
   * The workspace as every writer's file had it at `commit`, read from the cursor (#174 merge
   * check): only the files whose blob changed since the cursor's commit are read. When each of
   * those holds all it held (a writer's file only grows, A821) and none is gone, they are applied
   * over the cursor's document, which is then exactly the workspace at `commit`; else (a purge
   * that took a file out, a step back to an older commit) it is made again from every file.
   */
  private async moveTo(commit: string): Promise<Reading> {
    const cursor = this.cursor;
    if (cursor?.commit === commit) return cursor.reading;
    const dir = `${this.layout.base}workspace/`;
    const oids = await this.filesIn(commit, dir);
    const changed = [...oids.keys()].filter((path) => cursor?.oids.get(path) !== oids.get(path));
    // Every update at `commit`: the cursor's own for a blob it has (a file gone is not), else
    // read now.
    const parts = new Map<string, Part>();
    for (const [path, part] of cursor?.parts ?? []) {
      if (cursor?.oids.get(path) === oids.get(path)) parts.set(path, part);
    }
    if (changed.length > 0) {
      for (const [path, bytes] of await this.transport.read(commit, changed)) {
        // Its content ids say whether it is an update at all (as `isUpdate`), in the same decode.
        const ids = contentIds(bytes);
        if (ids) parts.set(path, { bytes, ids });
      }
    }
    const added = cursor ? addedSince(cursor.parts, parts) : null;
    const doc = cursor && added ? cursor.doc : new Y.Doc();
    if (doc !== cursor?.doc) cursor?.doc.destroy();
    // Until the document is all of `commit`, there is no cursor: one that failed half way is
    // never read from again.
    this.cursor = null;
    try {
      // One by one in one transaction: the document their merge makes, without merging first.
      doc.transact(() => {
        for (const bytes of added ?? [...parts.values()].map((part) => part.bytes)) {
          Y.applyUpdate(doc, bytes);
        }
      });
      const reading = readingOf(doc);
      this.cursor = { commit, doc, oids, parts, reading };
      return reading;
    } catch (error) {
      doc.destroy();
      throw error;
    }
  }
}
