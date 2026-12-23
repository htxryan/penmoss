/**
 * A writer's own file, worked out from the live document (A2018): the same content as the
 * difference between the whole encoded document and the files at head, which is how it was made
 * before, whoever wrote what.
 */
import * as Y from '@y/y';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { contentIds, mayPurge, mergeUpdates, newDoc, ownFile } from '../src/yjs';

type Step =
  | { readonly do: 'set'; readonly by: number; readonly key: string; readonly value: string }
  | { readonly do: 'delete'; readonly by: number; readonly key: string }
  | { readonly do: 'type'; readonly by: number; readonly at: number; readonly text: string }
  | { readonly do: 'cut'; readonly by: number; readonly at: number; readonly length: number }
  | { readonly do: 'push' | 'pull'; readonly by: number };

const by = fc.integer({ min: 0, max: 2 });
const key = fc.constantFrom('a', 'b', 'c');
const at = fc.nat(12);
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ do: fc.constant('set' as const), by, key, value: fc.string({ maxLength: 4 }) }),
  fc.record({ do: fc.constant('delete' as const), by, key }),
  fc.record({
    do: fc.constant('type' as const),
    by,
    at,
    text: fc.string({ minLength: 1, maxLength: 4 }),
  }),
  fc.record({ do: fc.constant('cut' as const), by, at, length: fc.integer({ min: 1, max: 4 }) }),
  fc.record({ do: fc.constantFrom('push' as const, 'pull' as const), by }),
);

/** The ids of an update, to compare two that may cut the same content into other pieces. */
const plain = ({ inserts, deletes }: Y.ContentIds) => {
  const ranges = (set: Y.IdSet) =>
    [...set.clients]
      .map(([client, each]) => [client, each.getIds().map(({ clock, len }) => [clock, len])])
      .sort((a, b) => (a[0] as number) - (b[0] as number));
  return { inserts: ranges(inserts), deletes: ranges(deletes) };
};
const ids = (update: Uint8Array) => plain(contentIds(update)!);

/** The way it was worked out before: the whole document encoded, less the files at head. */
function fromWhole(doc: Y.Doc, files: readonly Uint8Array[], own: Uint8Array | null) {
  const local = Y.encodeStateAsUpdate(doc);
  const mine = contentIds(local)!;
  const missing =
    files.length > 0 ? Y.excludeContentIds(mine, contentIds(mergeUpdates(files))!) : mine;
  if (missing.inserts.isEmpty() && missing.deletes.isEmpty()) return null;
  const delta = Y.intersectUpdateWithContentIds(local, missing);
  return own ? mergeUpdates([own, delta]) : delta;
}

/** The writer's file, checked to hold just what the earlier way gives. */
function same(doc: Y.Doc, files: readonly Uint8Array[], own: Uint8Array | null) {
  const next = ownFile(
    doc,
    files.map((file) => contentIds(file)!),
    own,
  );
  const before = fromWhole(doc, files, own);
  expect(next && ids(next.bytes)).toEqual(before && ids(before));
  if (!next) return null;
  // What the engine keeps as the file's ids is what they are.
  const kept = Y.mergeContentIds([...(own ? [contentIds(own)!] : []), next.added]);
  expect(plain(kept)).toEqual(ids(next.bytes));
  return next.bytes;
}

const everything = (doc: Y.Doc) => ({
  map: doc.get('map').toJSON(),
  text: doc.get('text').toJSON(),
});

describe('a writer’s own file', () => {
  it('holds what no file at head has, and the files make every document', () => {
    fc.assert(
      fc.property(fc.array(step, { minLength: 5, maxLength: 60 }), (steps) => {
        const docs = [newDoc(11), newDoc(22), newDoc(33)];
        const head = new Map<number, Uint8Array>();
        const push = (who: number) => {
          const next = same(docs[who]!, [...head.values()], head.get(who) ?? null);
          if (next) head.set(who, next);
        };
        for (const each of steps) {
          const doc = docs[each.by]!;
          const text = doc.get('text');
          if (each.do === 'set') doc.get('map').setAttr(each.key, each.value);
          else if (each.do === 'delete') {
            if (doc.get('map').hasAttr(each.key)) doc.get('map').deleteAttr(each.key);
          } else if (each.do === 'type') text.insert(Math.min(each.at, text.length), each.text);
          else if (each.do === 'cut') {
            const from = Math.min(each.at, text.length);
            const length = Math.min(each.length, text.length - from);
            if (length > 0) text.delete(from, length);
          } else if (each.do === 'push') push(each.by);
          else for (const file of head.values()) Y.applyUpdate(doc, file);
        }
        for (const who of [0, 1, 2]) push(who);
        const files = [...head.values()];
        for (const doc of docs) for (const file of files) Y.applyUpdate(doc, file);
        const fresh = newDoc(44);
        for (const file of files) Y.applyUpdate(fresh, file);
        for (const doc of docs) expect(everything(doc)).toEqual(everything(fresh));
        for (const [i, doc] of docs.entries()) same(doc, files, head.get(i) ?? null);
      }),
      { numRuns: 300 },
    );
  });

  it('keeps content Yjs holds back', () => {
    const from = newDoc(11);
    from.get('text').insert(0, 'one');
    const first = Y.encodeStateAsUpdate(from);
    const before = Y.encodeStateVector(from);
    from.get('text').insert(3, ' two');
    const later = Y.encodeStateAsUpdate(from, before);
    const doc = newDoc(22);
    Y.applyUpdate(doc, later);
    const file = ownFile(doc, [], null)!;
    const fresh = newDoc(33);
    Y.applyUpdate(fresh, mergeUpdates([first, file.bytes]));
    expect(everything(fresh)).toEqual(everything(from));
  });

  it('knows a log that can hold no purge', () => {
    const doc = newDoc(11);
    doc.get('notes').setAttr('n1', 'a plain note');
    expect(mayPurge(Y.encodeStateAsUpdate(doc))).toBe(false);
    doc.get('purged').setAttr('n1', 5);
    expect(mayPurge(Y.encodeStateAsUpdate(doc))).toBe(true);
    doc.get('purged').setAttr('n1', 6);
    expect(mayPurge(Y.encodeStateAsUpdate(doc))).toBe(true);
  });
});
