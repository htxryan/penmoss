/** Reading threads from the note's Yjs document (T48, A770). */
import * as Y from '@y/y';
import { stringOrNull } from '@penmoss/core/guards';
import {
  type AnchorContext,
  type CommentAnchor,
  type CommentAuthor,
  type CommentData,
  type CommentDelivery,
  type ItemPlace,
  type CommentTarget,
  type DeliveryState,
  NOTE_COMMENTS,
  type RelativePositionJson,
  type ThreadData,
} from './types';

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function authorOf(value: unknown): CommentAuthor | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, kind, label } = value as Record<string, unknown>;
  if (typeof id !== 'string' || (kind !== 'device' && kind !== 'agent')) return null;
  return { id, kind, label: typeof label === 'string' ? label : id };
}

function positionOf(value: unknown): RelativePositionJson | null {
  if (typeof value !== 'object' || value === null) return null;
  const { type, tname, item, assoc } = value as Record<string, unknown>;
  const id = (v: unknown) =>
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { client?: unknown }).client === 'number' &&
    typeof (v as { clock?: unknown }).clock === 'number'
      ? { client: (v as { client: number }).client, clock: (v as { clock: number }).clock }
      : undefined;
  const out: { -readonly [K in keyof RelativePositionJson]: RelativePositionJson[K] } = {};
  const t = id(type);
  const i = id(item);
  if (t) out.type = t;
  if (typeof tname === 'string') out.tname = tname;
  if (i) out.item = i;
  if (typeof assoc === 'number') out.assoc = assoc;
  return out.type || out.tname ? out : null;
}

function anchorOf(value: unknown): CommentAnchor | null {
  if (typeof value !== 'object' || value === null) return null;
  const { from, to } = value as Record<string, unknown>;
  const start = positionOf(from);
  if (!start) return null;
  return { from: start, to: to == null ? null : positionOf(to) };
}

export function targetOf(value: unknown): CommentTarget | null {
  if (typeof value !== 'object' || value === null) return null;
  // A target from the server's time names a token, not a writer: it can no longer be delivered.
  const { writer, session, label } = value as Record<string, unknown>;
  if (typeof writer !== 'string' || typeof session !== 'string') return null;
  return { writer, session, label: typeof label === 'string' ? label : session };
}

const DELIVERY_STATES: readonly DeliveryState[] = ['waiting', 'sent', 'seen', 'replied', 'failed'];

export function deliveryOf(value: unknown): CommentDelivery | null {
  if (typeof value !== 'object' || value === null) return null;
  const { state, commentId, session, at, reason } = value as Record<string, unknown>;
  if (!DELIVERY_STATES.includes(state as DeliveryState)) return null;
  if (typeof commentId !== 'string' || typeof session !== 'string') return null;
  return {
    state: state as DeliveryState,
    commentId,
    session,
    at: num(at) ?? 0,
    ...(reason === 'gone' || reason === 'scope' || reason === 'revoked' ? { reason } : {}),
  };
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : [];

function contextOf(value: unknown): AnchorContext | null {
  if (typeof value !== 'object' || value === null) return null;
  const { prefix, suffix, headings, block } = value as Record<string, unknown>;
  const { ordinal, text } = (typeof block === 'object' && block !== null ? block : {}) as Record<
    string,
    unknown
  >;
  return {
    prefix: stringOrNull(prefix) ?? '',
    suffix: stringOrNull(suffix) ?? '',
    headings: strings(headings),
    block: { ordinal: num(ordinal) ?? 0, text: stringOrNull(text) ?? '' },
  };
}

function commentOf(node: Y.Node): CommentData | null {
  const id = stringOrNull(node.getAttr('id'));
  const author = authorOf(node.getAttr('author'));
  if (!id || !author) return null;
  const edited = num(node.getAttr('edited'));
  const removed = node.getAttr('removed') === true;
  return {
    id,
    author,
    body: removed ? '' : (stringOrNull(node.getAttr('body')) ?? ''),
    at: num(node.getAttr('at')) ?? 0,
    ...(edited !== null ? { edited } : {}),
    ...(removed ? { removed: true as const } : {}),
  };
}

/** A thread on an item's file (PEN-297 T8): its scope and place, when both are well formed. */
function placeOf(scope: unknown, value: unknown): { scope?: 'item'; place?: ItemPlace } {
  if (scope !== 'item' || !value || typeof value !== 'object') return {};
  const { file, element } = value as Record<string, unknown>;
  if (typeof file !== 'string' || file.length === 0 || file.length > 500) return {};
  if (element === undefined) return { scope: 'item', place: { file } };
  if (!element || typeof element !== 'object') return {};
  const { selector, text } = element as Record<string, unknown>;
  if (typeof selector !== 'string' || typeof text !== 'string') return {};
  return {
    scope: 'item',
    place: { file, element: { selector: selector.slice(0, 500), text: text.slice(0, 200) } },
  };
}

function threadOf(id: string, node: Y.Node): ThreadData | null {
  const author = authorOf(node.getAttr('author'));
  if (!author) return null;
  const comments: CommentData[] = [];
  for (const child of node.toArray()) {
    if (!(child instanceof Y.Node)) continue;
    const comment = commentOf(child);
    if (comment) comments.push(comment);
  }
  const target = targetOf(node.getAttr('target'));
  const delivery = deliveryOf(node.getAttr('delivery'));
  const resolvedAt = num(node.getAttr('resolvedAt'));
  const resolvedBy = authorOf(node.getAttr('resolvedBy'));
  const context = contextOf(node.getAttr('context'));
  return {
    id,
    anchor: anchorOf(node.getAttr('anchor')),
    quote: stringOrNull(node.getAttr('quote')) ?? '',
    ...(node.getAttr('scope') === 'note' ? { scope: 'note' as const } : {}),
    ...placeOf(node.getAttr('scope'), node.getAttr('place')),
    ...(context ? { context } : {}),
    status: node.getAttr('status') === 'resolved' ? 'resolved' : 'open',
    created: num(node.getAttr('created')) ?? 0,
    author,
    ...(target ? { target } : {}),
    ...(delivery ? { delivery } : {}),
    ...(resolvedAt !== null ? { resolvedAt } : {}),
    ...(resolvedBy ? { resolvedBy } : {}),
    comments,
  };
}

export function threadNode(doc: Y.Doc, id: string): Y.Node | null {
  const value: unknown = doc.get(NOTE_COMMENTS).getAttr(id);
  return value instanceof Y.Node ? value : null;
}

/** Every thread, in no particular order (`orderThreads` sorts them as the panel lists them). */
export function readThreads(doc: Y.Doc): ThreadData[] {
  const threads: ThreadData[] = [];
  for (const [id, value] of doc.get(NOTE_COMMENTS).attrEntries()) {
    if (!(value instanceof Y.Node)) continue;
    const thread = threadOf(String(id), value);
    if (thread) threads.push(thread);
  }
  return threads;
}

export function readThread(doc: Y.Doc, id: string): ThreadData | null {
  const node = threadNode(doc, id);
  return node ? threadOf(id, node) : null;
}
