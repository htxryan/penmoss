/** `applyKeepingId` (A821): a doc keeps its client id whatever an update brings, and says when it was its own content. */
import * as Y from '@y/y';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyKeepingId, newDoc } from '../src/yjs';

const OWN = 77;
const text = (doc: Y.Doc, words: string) => doc.get('t').insert(doc.get('t').length, [words]);
/** A doc of client 77 with two changes, and each change's own update. */
function writer() {
  const doc = newDoc(OWN);
  const updates: Uint8Array[] = [];
  doc.on('update', (bytes: Uint8Array) => updates.push(bytes));
  text(doc, 'one');
  text(doc, 'two');
  return { doc, updates, all: Y.encodeStateAsUpdate(doc) };
}

describe('applyKeepingId', () => {
  beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => undefined));
  afterEach(() => {
    expect(console.log).not.toHaveBeenCalled(); // Yjs's warning about a changed client id.
    vi.restoreAllMocks();
  });

  it('takes its own content back under its id', () => {
    const doc = newDoc(OWN);
    const seen: number[] = [];
    doc.on('update', () => seen.push(doc.clientID));
    expect(applyKeepingId(doc, writer().all, null)).toBe(true);
    expect(doc.clientID).toBe(OWN);
    expect(seen).toEqual([OWN]);
    expect(applyKeepingId(doc, writer().all, null)).toBe(false);
  });

  it('takes the part it lacks, given as a change of its own', () => {
    const { updates } = writer();
    const doc = newDoc(OWN);
    expect(applyKeepingId(doc, updates[0]!, null)).toBe(true);
    expect(applyKeepingId(doc, updates[1]!, null)).toBe(true);
    expect(doc.clientID).toBe(OWN);
    expect(doc.get('t').toArray()).toEqual(['one', 'two']);
  });

  it('says nothing of another writer’s content', () => {
    const doc = newDoc(1);
    expect(applyKeepingId(doc, writer().all, null)).toBe(false);
    expect(doc.clientID).toBe(1);
  });

  it('says so when its own content is held back', () => {
    const base = newDoc(5);
    text(base, 'base');
    const mine = newDoc(OWN);
    Y.applyUpdate(mine, Y.encodeStateAsUpdate(base));
    text(mine, 'mine');
    const doc = newDoc(OWN);
    const change = Y.encodeStateAsUpdate(mine, Y.encodeStateVector(base));
    expect(applyKeepingId(doc, change, null)).toBe(true);
    expect(doc.clientID).toBe(OWN);
    expect(doc.get('t').length).toBe(0);
  });
});
