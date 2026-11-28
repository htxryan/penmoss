/**
 * A writer lent to a profile that keeps nothing (PEN-199): a browser on a shared computer opens
 * a new, empty store each visit, and the relay lends it the writer it kept. Ten visits that each
 * edit add one writer's files, not ten; every visit's edits stay, and the Mac reads them all. A
 * secret that doesn't match is a new writer, as for a copied profile (A821).
 */
import { readTitle } from '@penmoss/model/note';
import { NOTE_ROOT } from '@penmoss/model/replica';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import {
  GitNotebookEngine,
  MemoryStorage,
  MemoryTransport,
  NotebookOps,
  type WriterRecord,
  type WriterSecrets,
} from '../src';
import { testNotebook, titles } from './support/notebooks';

/** The relay's side: one writer kept for whoever borrows it. */
function lender(): WriterSecrets & { secret: string | null; record: WriterRecord | null } {
  const held = {
    secret: null as string | null,
    record: null as WriterRecord | null,
    get: () => Promise.resolve(held.secret),
    set: (secret: string) => {
      held.secret = secret;
      return Promise.resolve();
    },
    resume: () => Promise.resolve(held.record),
    keep: (writer: WriterRecord) => {
      held.record = writer;
      return Promise.resolve();
    },
  };
  return held;
}

function append(engine: GitNotebookEngine, noteId: string, text: string): void {
  const doc = engine.replica.note(noteId)!;
  doc.transact(() => {
    const p = new Y.Node('paragraph');
    doc.get(NOTE_ROOT).insert(doc.get(NOTE_ROOT).length, [p]);
    p.insert(0, text);
  });
}

const writersOf = (nb: ReturnType<typeof testNotebook>) =>
  nb.files().filter((path) => path.includes('/.penmoss/actors/'));

describe('a writer lent to a store that keeps nothing', () => {
  it('goes on with one writer across visits, keeping every visit’s edits', async () => {
    const nb = testNotebook({ dir: 'notes' });
    const mac = await nb.open('Mac', { create: true });
    const id = mac.ops.createNote({ title: 'Shared', markdown: 'from the Mac' });
    await mac.engine.sync();

    const kept = lender();
    const ids = new Set<string>();
    for (let visit = 1; visit <= 10; visit++) {
      nb.tick();
      const browser = await GitNotebookEngine.open({
        transport: new MemoryTransport({ remote: nb.remote, branch: 'main', root: 'notes/' }),
        storage: new MemoryStorage(),
        secrets: kept,
        writer: { kind: 'device', label: 'Shared Computer' },
        clock: nb.clock,
        newId: nb.newId,
      });
      await browser.sync();
      append(browser, id, `visit ${visit}`);
      if (visit === 3) {
        new NotebookOps(browser, nb.clock, nb.newId).createNote({
          title: 'Made on visit 3',
          markdown: 'there',
        });
      }
      await browser.sync();
      ids.add(browser.writer!.id);
    }
    expect(ids.size).toBe(1);
    expect(writersOf(nb)).toHaveLength(2);

    await mac.engine.sync();
    const text = Y.encodeStateAsUpdate(mac.engine.replica.note(id)!).byteLength;
    expect(text).toBeGreaterThan(0);
    const body = JSON.stringify(mac.engine.replica.note(id)!.get(NOTE_ROOT).toJSON());
    for (let visit = 1; visit <= 10; visit++) expect(body).toContain(`visit ${visit}`);
    expect(titles(mac)).toContain('Made on visit 3');
    expect(readTitle(mac.ops.requireNote(id))).toBe('Shared');
  });

  it('is a new writer when the secret it was lent doesn’t match', async () => {
    const nb = testNotebook({ dir: 'notes' });
    const mac = await nb.open('Mac', { create: true });
    await mac.engine.sync();
    const kept = lender();
    const open = () =>
      GitNotebookEngine.open({
        transport: new MemoryTransport({ remote: nb.remote, branch: 'main', root: 'notes/' }),
        storage: new MemoryStorage(),
        secrets: kept,
        writer: { kind: 'device', label: 'Shared Computer' },
        clock: nb.clock,
        newId: nb.newId,
      });
    const first = await open();
    await first.sync();
    const before = first.writer!.id;
    kept.secret = 'f'.repeat(64);
    const second = await open();
    await second.sync();
    expect(second.writer!.id).not.toBe(before);
    expect(kept.record!.id).toBe(second.writer!.id);
  });
});
