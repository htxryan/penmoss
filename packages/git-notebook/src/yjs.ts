/** Yjs helpers the engine shares (T50). */
import { hasPending as holdsBack } from '@penmoss/model/yjs14';
import * as Y from '@y/y';

/** Updates applied from the repository: never a local change, so never marked dirty. */
export const GIT_ORIGIN = Symbol('penmoss-git');
/** The engine's own bookkeeping writes (`changedAt/<writer>`): carried, never marked dirty. */
export const ENGINE_ORIGIN = Symbol('penmoss-git-engine');
/** Changes the engine reads back from the device's store (the Mac app's windows, A851): local. */
export const LOCAL_STORE_ORIGIN = Symbol('penmoss-git-store');

const isEmpty = (ids: Y.ContentIds) => ids.inserts.isEmpty() && ids.deletes.isEmpty();

/** `Y.mergeUpdates` over bytes from anywhere (a file, a fetch). */
export function mergeUpdates(parts: readonly Uint8Array[]): Uint8Array {
  return Y.mergeUpdates(parts as Uint8Array<ArrayBuffer>[]);
}

/**
 * A writer's own file (A821, G0's change to #147's A741): its file at head plus what the local
 * document has that no file at head has. The difference is taken over content ids, inserts and
 * deletes alike, so a delete another writer already logged is never copied (#147's
 * `encodeStateAsUpdate(local, stateVector(head))` carries the whole delete set, and made 31% more
 * commits in G0). Nothing is marked sent: a lost push loses nothing, and the next sync computes
 * the same difference. Null when the head lacks nothing; else the file, and the ids it adds to the
 * one at head.
 */
// @y/y rc.29's declarations use ContentIds in updates.d.ts without importing it (as in
// @penmoss/model's yjs14.ts): restate the type.
type ContentIdsOf = (update: Uint8Array) => Y.ContentIds;
const contentIdsOf = Y.createContentIdsFromUpdate as ContentIdsOf;
const intersect = Y.intersectUpdateWithContentIds as (
  update: Uint8Array,
  ids: Y.ContentIds,
) => Uint8Array;

export function ownFile(
  local: Y.Doc,
  /** The content ids of each file at head. */
  headIds: readonly Y.ContentIds[],
  ownAtHead: Uint8Array | null,
): { readonly bytes: Uint8Array; readonly added: Y.ContentIds } | null {
  // Read from the document as it is: encoding all of it to read its ids back took a second for
  // the WorkspaceDoc of 50,000 notes. Content Yjs holds back, or a gap where some is missing, is
  // told apart only in the encoded document.
  const { store } = local;
  const whole =
    store.pendingStructs !== null || store.pendingDs !== null || !store.skips.isEmpty()
      ? Y.encodeStateAsUpdate(local)
      : null;
  let missing = whole ? contentIdsOf(whole) : Y.createContentIdsFromDoc(local, true);
  for (const ids of headIds) missing = Y.excludeContentIds(missing, ids);
  if (isEmpty(missing)) return null;
  const delta = intersect(whole ?? encodedFrom(local, missing.inserts), missing);
  return { bytes: ownAtHead ? mergeUpdates([ownAtHead, delta]) : delta, added: missing };
}

/** `doc` encoded from the first of `inserts` of each client on: at least those, and every delete. */
function encodedFrom(doc: Y.Doc, inserts: Y.IdSet): Uint8Array {
  const known = Y.decodeStateVector(Y.encodeStateVector(doc));
  for (const [client, ranges] of inserts.clients) {
    const first = ranges.getIds()[0];
    if (first) known.set(client, first.clock);
  }
  return Y.encodeStateAsUpdate(doc, Y.encodeStateVector(known));
}

const PURGED = /* @__PURE__ */ new TextEncoder().encode('purged');

/**
 * Whether an update may set anything in a root node of this name (`WORKSPACE_PURGED`): Yjs writes
 * the name as it is, once for each key of it at least. False is certain; true may be a title.
 */
export function mayPurge(update: Uint8Array): boolean {
  for (let at = update.indexOf(PURGED[0]!); at !== -1; at = update.indexOf(PURGED[0]!, at + 1)) {
    if (PURGED.every((byte, i) => update[at + i] === byte)) return true;
  }
  return false;
}

/** An update's content ids (inserts and deletes); null when the bytes are not an update. */
export function contentIds(bytes: Uint8Array): Y.ContentIds | null {
  try {
    return contentIdsOf(bytes);
  } catch {
    return null;
  }
}

/**
 * What `newer` (an update, with its content ids) has that `older`'s ids lack, or null when it
 * lacks something `older` has, inserts and deletes alike: then `newer` is no writer's file that
 * only grew (A821), and applying it over a document with `older` is not the document `newer`
 * alone makes. Empty (an update of nothing) when they are the same.
 */
export function grownBy(
  newer: Uint8Array,
  newerIds: Y.ContentIds,
  olderIds: Y.ContentIds,
): Uint8Array | null {
  if (!isEmpty(Y.excludeContentIds(olderIds, newerIds))) return null;
  return intersect(newer, Y.excludeContentIds(newerIds, olderIds));
}

/** A new document under `clientID` (one per writer session, A821), or Yjs's own random one. */
export function newDoc(clientID?: number): Y.Doc {
  const doc = new Y.Doc();
  if (clientID !== undefined) doc.clientID = clientID;
  return doc;
}

/**
 * A copy of `doc` under its own client id: changes to it reach `doc` only when applied. `breathe`
 * lets the page run between encoding it and reading it in.
 */
export async function forkDoc(
  doc: Y.Doc,
  clientID: number,
  breathe: () => Promise<void>,
): Promise<Y.Doc> {
  const update = Y.encodeStateAsUpdate(doc);
  await breathe();
  const fork = newDoc(clientID);
  applyKeepingId(fork, update, null);
  return fork;
}

/** A random 31-bit Yjs client id (never 0), as Yjs makes them. */
export function randomClientId(random: () => number = Math.random): number {
  return (Math.floor(random() * 0x7fffffff) || 1) >>> 0;
}

/** A random client id none of `used` is (A821: never one with content anywhere yet). */
export function freshClientId(
  used: ReadonlySet<number>,
  random: () => number = Math.random,
): number {
  for (;;) {
    const id = randomClientId(random);
    if (!used.has(id)) return id;
  }
}

/**
 * Applies `update` to `doc` and keeps `doc`'s client id (A821). Yjs gives a doc a new random id
 * when a remote update brings content under its own id (and prints a warning): right for a doc
 * that may collide, wrong for a writer's own content coming back from its saved state or the
 * branch, where the engine decides (a persisted id, or a fresh one when the profile is behind).
 * True when the update has content under `doc`'s id that `doc` lacked.
 *
 * Yjs says itself what it added, so the update is read once: reading its clients first took
 * longer than applying it, for the whole WorkspaceDoc at each change to a big notebook.
 */
export function applyKeepingId(doc: Y.Doc, update: Uint8Array, origin: unknown): boolean {
  const own = doc.clientID;
  const before = doc.store.getClock(own);
  // Yjs looks at the id once, between these two events: a stand-in is there only then.
  const hide = (transaction: Y.Transaction) => {
    const added = transaction.insertSet.clients;
    if (transaction.local || !added.has(own)) return;
    let standIn = (own ^ 0x5a5a5a5a) >>> 0;
    while (added.has(standIn)) standIn = (standIn + 1) >>> 0;
    doc.clientID = standIn;
  };
  const show = () => {
    doc.clientID = own;
  };
  doc.on('afterTransaction', hide);
  doc.on('afterTransactionCleanup', show);
  try {
    Y.applyUpdate(doc, update, origin);
  } finally {
    doc.off('afterTransaction', hide);
    doc.off('afterTransactionCleanup', show);
    show();
  }
  if (doc.store.getClock(own) > before) return true;
  // Its own content may be held back, waiting for what it builds on: its clocks are used too.
  if (!hasPendingStructs(doc)) return false;
  return (Y.decodeStateVector(Y.encodeStateVectorFromUpdate(update)).get(own) ?? 0) > before;
}

/**
 * Whether Yjs holds content for `doc` it has not applied: a struct whose dependency is missing.
 * @y/y rc.29 can drop such a struct when the dependency comes in a later update (A1148), and then
 * only that struct's own update brings it back, so the engine applies the doc's files again.
 * Pending deletions do not count (@penmoss/model's `hasPending` says why).
 */
export function hasPendingStructs(doc: Y.Doc): boolean {
  return holdsBack(doc, { deletes: false });
}

/** Whether `bytes` decode as a Yjs update (a writer's file may be corrupt, A822). */
export function isUpdate(bytes: Uint8Array): boolean {
  try {
    Y.decodeUpdate(bytes);
    return true;
  } catch {
    return false;
  }
}
