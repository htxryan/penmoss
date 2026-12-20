/**
 * A writer (T50, A821): one install of one notebook. Its id names its files, so it writes only
 * its own. The id is bound to a secret kept outside the profile (the Keychain, the Keystore, the
 * CLI's credential store): a copied profile (a restored backup, a cloned data folder) has the
 * docs but not the secret, so it gets a new id and never writes into another writer's files.
 */
import { sha256HexText } from '@penmoss/core/attachments';
import { ulid } from '@penmoss/core/ids';

export type WriterKind = 'device' | 'agent';

/** `Penmoss-Writer: <writer> (agent "<label>")`, as `commitMessage` writes it. */
const TRAILER = /^Penmoss-Writer: ([0-9A-Z]{26}) \((device|agent) "([^"]*)"\)$/m;

/** Formats the `Penmoss-Writer` trailer line for a commit message. */
export function writerTrailer(writer: {
  readonly id: string;
  readonly kind: WriterKind;
  readonly label: string;
}): string {
  const label = writer.label.replace(/["\r\n]/g, ' ').trim();
  return `Penmoss-Writer: ${writer.id} (${writer.kind} "${label}")`;
}

/** The writer a commit's trailer names, or null (a commit from before the trailer). */
export function commitWriter(
  message: string,
): { readonly id: string; readonly kind: WriterKind; readonly label: string } | null {
  const match = TRAILER.exec(message);
  if (!match) return null;
  return { id: match[1]!, kind: match[2] === 'agent' ? 'agent' : 'device', label: match[3]! };
}

/** What the profile keeps about its writer. */
export interface WriterRecord {
  readonly id: string;
  /** SHA-256 (hex) of the secret: the profile never holds the secret itself. */
  readonly secretHash: string;
  readonly kind: WriterKind;
  readonly label: string;
}

/** Where the writer's secret lives, outside the profile. */
export interface WriterSecrets {
  get(): Promise<string | null>;
  set(secret: string): Promise<void>;
  /**
   * A writer to go on with when the profile has none (PEN-199): a browser that keeps nothing
   * past its tab is a new profile each visit, and the relay lends it a writer it kept, so the
   * repository doesn't gain a writer's files per visit. It is taken only when the secret here
   * matches; its own content arriving from the branch then moves it to a new client id (A821).
   */
  resume?(): Promise<WriterRecord | null>;
  /** Keeps a writer this profile made, for `resume` (PEN-199). */
  keep?(writer: WriterRecord): Promise<void>;
}

export class MemorySecrets implements WriterSecrets {
  constructor(private secret: string | null = null) {}
  get(): Promise<string | null> {
    return Promise.resolve(this.secret);
  }
  set(secret: string): Promise<void> {
    this.secret = secret;
    return Promise.resolve();
  }
}

function newSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The profile's writer when its secret matches; otherwise a new writer (a first sync, or a copied
 * profile) with a new secret. `fresh` says which, so the caller resets its own client ids.
 */
export async function ensureWriter(
  current: WriterRecord | null,
  secrets: WriterSecrets,
  who: { readonly kind: WriterKind; readonly label: string },
  newId: () => string = ulid,
): Promise<{ writer: WriterRecord; fresh: boolean; previous: string | null }> {
  const secret = await secrets.get();
  const known = current ?? (secrets.resume ? await secrets.resume() : null);
  if (known && secret && known.secretHash === (await sha256HexText(secret))) {
    const writer =
      known.label === who.label && known.kind === who.kind
        ? known
        : { ...known, kind: who.kind, label: who.label };
    if (writer !== current && secrets.keep && writer !== known) await secrets.keep(writer);
    return { writer, fresh: false, previous: null };
  }
  const next = newSecret();
  await secrets.set(next);
  const writer: WriterRecord = {
    id: newId(),
    secretHash: await sha256HexText(next),
    kind: who.kind,
    label: who.label,
  };
  await secrets.keep?.(writer);
  return { writer, fresh: true, previous: current?.id ?? null };
}
