/**
 * Writers for the app in a browser (PEN-199). Every install of a notebook is a writer with its own
 * files in the repository, bound to a secret kept outside the profile (A821): the Mac keeps it in
 * the Keychain, and a browser, which has none, keeps it on the relay that serves it.
 *
 * - **A kept browser** (My Computer) names itself by a random id it keeps in its own storage, and
 *   has one writer per notebook here, for as long as it is kept.
 * - **A shared computer** keeps nothing past its tab, so each visit would be a new writer, and
 *   the repository would gain a writer's files per visit. It borrows one from a pool kept per
 *   notebook instead, leased to its session, and the next session borrows it again. Two sessions
 *   at once borrow two. A lease ends with its session (signed out, or its five minutes ran out).
 *
 * What is kept is the writer's secret and its record (id, secret hash, kind, label): the browser's
 * engine takes the record only when the secret matches (`WriterSecrets.resume`). Kept in the
 * relay's Durable Object, like its App's key and the notebooks' tokens; never shown on a page.
 */
import type { WriterRecord } from '@penmoss/git-notebook';
import type { Blobs } from './storage';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const KEPT = 'browser-writer:';
const POOL = 'writer-pool:';
const BROWSER_ID = /^[0-9a-f]{32}$/;
const SECRET = /^[0-9a-f]{64}$/;
const WRITER_ID = /^[0-9A-Z]{26}$/;
/** At most this many writers in a notebook's pool: sessions open at once, past that, share none. */
const POOL_MAX = 8;

interface Held {
  secret: string | null;
  record: WriterRecord | null;
}

interface Slot extends Held {
  /** The session that has it now, or null. */
  session: string | null;
}

/** One call from the page: a writer member of the bridge, for one notebook. */
export type WriterCall =
  | { readonly action: 'get' | 'resume' }
  | { readonly action: 'set'; readonly secret: string }
  | { readonly action: 'keep'; readonly record: WriterRecord };

export type WriterAnswer =
  | { readonly ok: true; readonly value: string | WriterRecord | null }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } };

/** Who is asking: a kept browser by its id, or a shared computer's session. */
export type Borrower =
  | { readonly kind: 'kept'; readonly browser: string }
  | { readonly kind: 'shared'; readonly session: string };

function record(value: unknown): WriterRecord | null {
  if (!value || typeof value !== 'object') return null;
  const { id, secretHash, kind, label } = value as Record<string, unknown>;
  if (
    typeof id !== 'string' ||
    !WRITER_ID.test(id) ||
    typeof secretHash !== 'string' ||
    !SECRET.test(secretHash) ||
    (kind !== 'device' && kind !== 'agent') ||
    typeof label !== 'string' ||
    label.length > 200
  ) {
    return null;
  }
  return { id, secretHash, kind, label };
}

/** A call as the page sent it, checked; null when it isn't one. */
export function writerCall(value: unknown): WriterCall | null {
  if (!value || typeof value !== 'object') return null;
  const { action, secret } = value as Record<string, unknown>;
  if (action === 'get' || action === 'resume') return { action };
  if (action === 'set' && typeof secret === 'string' && SECRET.test(secret)) {
    return { action, secret };
  }
  if (action === 'keep') {
    const kept = record((value as { record?: unknown }).record);
    return kept ? { action, record: kept } : null;
  }
  return null;
}

export const isBrowserId = (value: unknown): value is string =>
  typeof value === 'string' && BROWSER_ID.test(value);

export class BrowserWriters {
  constructor(
    private readonly blobs: Blobs,
    /** Whether a session is still signed in (its lease ends with it). */
    private readonly live: (session: string) => Promise<boolean>,
  ) {}

  private read<T>(key: string): T | null {
    const bytes = this.blobs.get(key);
    return bytes ? (JSON.parse(decoder.decode(bytes)) as T) : null;
  }

  private write(key: string, value: unknown): void {
    this.blobs.put(key, encoder.encode(JSON.stringify(value)));
  }

  /** The place in the pool of this session's slot, a free or new one lent if it has none; or -1. */
  private async lease(notebook: string, session: string): Promise<number> {
    const key = `${POOL}${notebook}`;
    const ended = new Set<string>();
    if (!(this.read<Slot[]>(key) ?? []).some((slot) => slot.session === session)) {
      for (const slot of this.read<Slot[]>(key) ?? []) {
        if (slot.session !== null && !(await this.live(slot.session))) ended.add(slot.session);
      }
    }
    // Read again, and nothing waited for from here: another session asking at the same time has
    // taken its slot by now. Two sessions on one writer would write over each other's edits.
    const slots = this.read<Slot[]>(key) ?? [];
    let at = slots.findIndex((slot) => slot.session === session);
    if (at === -1) {
      at = slots.findIndex((slot) => slot.session === null || ended.has(slot.session));
      if (at === -1) {
        if (slots.length >= POOL_MAX) return -1;
        slots.push({ secret: null, record: null, session });
        at = slots.length - 1;
      }
      slots[at] = { ...slots[at]!, session };
      this.write(key, slots);
    }
    return at;
  }

  async call(notebook: string, who: Borrower, request: WriterCall): Promise<WriterAnswer> {
    if (who.kind === 'kept') {
      const key = `${KEPT}${who.browser}:${notebook}`;
      const held = this.read<Held>(key) ?? { secret: null, record: null };
      switch (request.action) {
        case 'get':
          return { ok: true, value: held.secret };
        case 'resume':
          return { ok: true, value: held.record };
        case 'set':
          // A new secret is a new writer: the record that follows is its.
          this.write(key, { secret: request.secret, record: null });
          return { ok: true, value: null };
        case 'keep':
          this.write(key, { ...held, record: request.record });
          return { ok: true, value: null };
      }
    }
    const at = await this.lease(notebook, who.session);
    // Every writer is out: nothing is lent, and nothing this session makes is kept.
    if (at === -1) return { ok: true, value: null };
    const slots = this.read<Slot[]>(`${POOL}${notebook}`) ?? [];
    const slot = slots[at]!;
    switch (request.action) {
      case 'get':
        return { ok: true, value: slot.secret };
      case 'resume':
        return { ok: true, value: slot.record };
      case 'set':
        slots[at] = { ...slot, secret: request.secret, record: null };
        break;
      case 'keep':
        slots[at] = { ...slot, record: request.record };
        break;
    }
    this.write(`${POOL}${notebook}`, slots);
    return { ok: true, value: null };
  }

  /** Gives back every writer this session borrowed (it signed out). */
  release(session: string): void {
    for (const key of this.blobs.keys(POOL)) {
      const slots = this.read<Slot[]>(key) ?? [];
      if (!slots.some((slot) => slot.session === session)) continue;
      this.write(
        key,
        slots.map((slot) => (slot.session === session ? { ...slot, session: null } : slot)),
      );
    }
  }

  /** Forgets a kept browser's writers (Forget This Browser, or its sign-out). */
  forget(browser: string): void {
    for (const key of this.blobs.keys(`${KEPT}${browser}:`)) this.blobs.delete(key);
  }

  /** A notebook the relay stopped serving: its writers here go with it. */
  dropNotebook(notebook: string): void {
    this.blobs.delete(`${POOL}${notebook}`);
    for (const key of this.blobs.keys(KEPT)) {
      if (key.endsWith(`:${notebook}`)) this.blobs.delete(key);
    }
  }
}
