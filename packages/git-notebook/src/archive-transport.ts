/**
 * A browser's transport to a big notebook (A2016): the relay's calls (`OpTransport`), and one
 * download of a whole commit (GitHub's tarball), which the relay passes on as it comes and never
 * holds. A first sync reads its files from that download. GitHub lists no more than about 70,000
 * files in one answer, so past that the list of files comes from the download too, and is kept
 * (`Listings`): from then on a sync asks only what changed since a commit it has the files of.
 */
import { gitBlobSha } from '@penmoss/core/mirror';
import { eachTarFile } from './tarball';
import {
  GitTransportError,
  type CommitInfo,
  type DirSnapshots,
  type GitTransport,
  type PushOutcome,
} from './transport';

/** Path → git blob id. */
export type Files = ReadonlyMap<string, string>;

/** Where the files at a commit are kept between visits. */
export interface Listings {
  load(): Promise<{ readonly head: string; readonly files: Files } | null>;
  save(head: string, files: Files): Promise<void>;
}

/** A read of at least this many files may be worth a download of the whole commit. */
export const ARCHIVE_AT = 25;
/** A read of this many always is, however big the notebook. */
const ARCHIVE_ALWAYS = 500;

/** Whether `wanted` of a notebook's `total` files are cheaper in one download than one by one. */
export const wantsArchive = (wanted: number, total: number): boolean =>
  wanted >= ARCHIVE_AT && wanted >= Math.min(ARCHIVE_ALWAYS, total / 50);

/** Files asked of the relay in one call: each is a call of its own to GitHub. */
const READ_AT_ONCE = ARCHIVE_AT - 1;
/** Commits whose files are held: the last sync's, one that lost a push race, and the new head. */
const HEADS_HELD = 3;
/** Files whose ids are worked out together. */
const HASHED_AT_ONCE = 200;
/** A bigger file (an attachment) is read when it is wanted, not kept from the download. */
const KEPT_FILE_BYTES = 1024 * 1024;
/** The download is kept in pieces of this size, which a browser may put on disk. */
const PIECE_BYTES = 8 * 1024 * 1024;

const ATTRIBUTES = /(^|\/)\.gitattributes$/;
/** Attributes that make a tarball differ from the commit it is of. */
const EXPORT_ATTRIBUTES = /\bexport-(ignore|subst)\b/;

/** The bytes of a download, by blob id, in pieces outside the page's own memory. */
class Kept {
  private readonly places = new Map<string, { piece: number; from: number; size: number }>();
  private readonly pieces: Blob[] = [];
  private filling: Uint8Array<ArrayBuffer>[] = [];
  private filled = 0;
  /** The piece read last: a sync reads files in the order the download had them. */
  private open: { piece: number; bytes: Uint8Array } | null = null;

  add(id: string, bytes: Uint8Array<ArrayBuffer>): void {
    if (this.places.has(id)) return;
    this.places.set(id, { piece: this.pieces.length, from: this.filled, size: bytes.byteLength });
    this.filling.push(bytes);
    this.filled += bytes.byteLength;
    if (this.filled >= PIECE_BYTES) this.seal();
  }

  seal(): void {
    if (this.filling.length === 0) return;
    this.pieces.push(new Blob(this.filling));
    this.filling = [];
    this.filled = 0;
  }

  size(id: string | undefined): number | undefined {
    return id === undefined ? undefined : this.places.get(id)?.size;
  }

  async read(id: string): Promise<Uint8Array | null> {
    const place = this.places.get(id);
    if (!place) return null;
    if (this.open?.piece !== place.piece) {
      const bytes = new Uint8Array(await this.pieces[place.piece]!.arrayBuffer());
      this.open = { piece: place.piece, bytes };
    }
    return this.open.bytes.slice(place.from, place.from + place.size);
  }
}

export class ArchiveTransport implements GitTransport {
  readonly root: string;
  /** The files at the commits read or made last, oldest first. */
  private readonly held = new Map<string, Files>();
  private kept: Kept | null = null;
  /** The commit downloaded last, or that GitHub gives no download of: not asked for again. */
  private downloaded: string | null = null;
  /** GitHub can't list this notebook: its files are kept in `listings`. */
  private unlisted = false;
  private stored: Promise<void> | null = null;
  private savedHead: string | null = null;
  private tell: (() => void) | null = null;

  constructor(
    private readonly calls: GitTransport & { cancel?(): void | Promise<void> },
    /** The tarball of a commit, gzipped, as it arrives. */
    private readonly download: (head: string) => Promise<ReadableStream<Uint8Array>>,
    private readonly listings: Listings,
  ) {
    this.root = calls.root;
  }

  reportTo(tell: (() => void) | null): void {
    this.tell = tell;
  }

  fetch(): Promise<string | null> {
    return this.calls.fetch();
  }

  async list(head: string): Promise<Files> {
    this.stored ??= this.loadStored();
    try {
      await this.stored;
    } catch (error) {
      this.stored = null;
      throw error;
    }
    let files = this.held.get(head);
    if (!files) {
      files = (await this.fromHeld(head)) ?? (await this.inFull(head));
      this.hold(head, files);
    }
    if (this.unlisted && this.savedHead !== head) {
      await this.listings.save(head, files);
      this.savedHead = head;
    }
    return files;
  }

  private async loadStored(): Promise<void> {
    const stored = await this.listings.load();
    if (!stored) return;
    this.unlisted = true;
    this.savedHead = stored.head;
    this.hold(stored.head, stored.files);
  }

  private hold(head: string, files: Files): void {
    this.held.delete(head);
    this.held.set(head, files);
    for (const old of this.held.keys()) {
      if (this.held.size <= HEADS_HELD) break;
      this.held.delete(old);
    }
  }

  /** The files at `head` from those of a commit held, and what changed since; null if unknown. */
  private async fromHeld(head: string): Promise<Files | null> {
    for (const [from, files] of [...this.held].reverse()) {
      const changes = await this.calls.changedFiles?.(from, head);
      if (changes) return patched(files, changes);
    }
    return null;
  }

  private async inFull(head: string): Promise<Files> {
    if (!this.unlisted) {
      try {
        return await this.calls.list(head);
      } catch (error) {
        if (!(error instanceof GitTransportError) || error.code !== 'unlisted') throw error;
      }
    }
    const files = await this.take(head, null);
    this.unlisted = true;
    return files;
  }

  /**
   * Downloads `head`'s tarball and keeps its files' bytes. With `listed`, only those that are the
   * file's blob (an export filter changes some); without, the files are what the tarball holds.
   */
  private async take(head: string, listed: Files | null): Promise<Files> {
    const files = new Map<string, string>();
    const kept = new Kept();
    let waiting: { path: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
    const settle = async () => {
      const ids = await Promise.all(waiting.map(({ bytes }) => gitBlobSha(bytes)));
      for (const [i, { path, bytes }] of waiting.entries()) {
        const id = ids[i]!;
        if (listed && listed.get(path) !== id) continue;
        files.set(path, id);
        if (bytes.byteLength <= KEPT_FILE_BYTES) kept.add(id, bytes);
      }
      waiting = [];
      this.tell?.();
    };
    const body = await this.download(head);
    let whole: boolean;
    try {
      whole = await eachTarFile(
        body.pipeThrough(
          new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>,
        ),
        ({ path, size }) =>
          listed
            ? listed.has(path) && size <= KEPT_FILE_BYTES
            : path.startsWith(this.root) || ATTRIBUTES.test(path),
        async ({ path }, bytes) => {
          if (!listed && ATTRIBUTES.test(path)) {
            if (EXPORT_ATTRIBUTES.test(new TextDecoder().decode(bytes))) throw exportsDiffer();
            if (!path.startsWith(this.root)) return;
          }
          waiting.push({ path, bytes });
          if (waiting.length >= HASHED_AT_ONCE) await settle();
        },
        { strip: 1, links: listed === null },
      );
    } catch (error) {
      if (error instanceof GitTransportError) throw error;
      throw cutShort(error);
    }
    // Files missing from a list would be taken for files someone deleted.
    if (!whole) throw cutShort();
    await settle();
    kept.seal();
    this.kept = kept;
    this.downloaded = head;
    return files;
  }

  /** Before `paths` at `head` are read: the download, when they are many and it lacks them. */
  private async prepare(head: string, files: Files, paths: readonly string[]): Promise<void> {
    if (this.downloaded === head) return;
    const missing = paths.filter((path) => this.kept?.size(files.get(path)) === undefined);
    if (!wantsArchive(missing.length, files.size)) return;
    try {
      await this.take(head, files);
    } catch (error) {
      // GitHub gives none: the files are read one by one.
      if (!(error instanceof GitTransportError) || error.code !== 'not_found') throw error;
      this.downloaded = head;
    }
  }

  async sizes(head: string, paths: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const files = await this.list(head);
    await this.prepare(head, files, paths);
    const out = new Map<string, number>();
    const others: string[] = [];
    for (const path of paths) {
      const size = this.kept?.size(files.get(path));
      if (size === undefined) others.push(path);
      else out.set(path, size);
    }
    // Without a list, GitHub has no sizes to give: the reader checks what it reads.
    if (others.length === 0 || this.unlisted || !this.calls.sizes) return out;
    for (const [path, size] of await this.calls.sizes(head, others)) out.set(path, size);
    return out;
  }

  /** What changed between two commits: from their files where both are held. */
  async changed(from: string, to: string): Promise<readonly string[] | null> {
    const [before, after] = [this.held.get(from), this.held.get(to)];
    return before && after ? differing(before, after) : this.calls.changed(from, to);
  }

  changedFiles(from: string, to: string): Promise<ReadonlyMap<string, string | null> | null> {
    return this.calls.changedFiles?.(from, to) ?? Promise.resolve(null);
  }

  async read(head: string, paths: readonly string[]): Promise<ReadonlyMap<string, Uint8Array>> {
    const files = this.held.get(head);
    if (files) await this.prepare(head, files, paths);
    const out = new Map<string, Uint8Array>();
    const others: string[] = [];
    for (const path of paths) {
      const id = files?.get(path);
      if (files && id === undefined) continue;
      const bytes = id === undefined ? null : ((await this.kept?.read(id)) ?? null);
      if (bytes) out.set(path, bytes);
      else others.push(path);
    }
    for (let at = 0; at < others.length; at += READ_AT_ONCE) {
      const part = await this.calls.read(head, others.slice(at, at + READ_AT_ONCE));
      for (const [path, bytes] of part) out.set(path, bytes);
      this.tell?.();
    }
    return out;
  }

  /** The commit, whose files are then known here: the next sync asks nothing about them. */
  async commit(
    head: string | null,
    changes: ReadonlyMap<string, Uint8Array | null>,
    message: string,
  ): Promise<string | null> {
    const commit = await this.calls.commit(head, changes, message);
    const before = head === null ? new Map<string, string>() : this.held.get(head);
    if (commit === null || !before) return commit;
    const ids = await Promise.all(
      [...changes].map(
        async ([path, bytes]) => [path, bytes ? await gitBlobSha(bytes) : null] as const,
      ),
    );
    this.hold(commit, patched(before, new Map(ids)));
    return commit;
  }

  push(commit: string): Promise<PushOutcome> {
    return this.calls.push(commit);
  }

  log(options?: {
    readonly paths?: readonly string[];
    readonly limit?: number;
  }): Promise<CommitInfo[]> {
    return this.calls.log(options);
  }

  readDir(commits: readonly string[], dir: string): Promise<DirSnapshots> {
    if (!this.calls.readDir) throw new GitTransportError('git', 'This host can’t read History.');
    return this.calls.readDir(commits, dir);
  }

  cancel(): void | Promise<void> {
    return this.calls.cancel?.();
  }

  /** After a sync: the download is done with. The relay keeps no clone, so it has nothing to do. */
  maintain(): Promise<void> {
    this.kept = null;
    this.downloaded = null;
    return Promise.resolve();
  }
}

/** `files` with `changes` made: a blob id, or null for a file gone. */
export function patched(files: Files, changes: ReadonlyMap<string, string | null>): Files {
  const out = new Map(files);
  for (const [path, id] of changes) {
    if (id === null) out.delete(path);
    else out.set(path, id);
  }
  return out;
}

/** The paths whose blob differs between two commits' files, a file in one only among them. */
export function differing(before: Files, after: Files): string[] {
  const out: string[] = [];
  for (const [path, id] of after) if (before.get(path) !== id) out.push(path);
  for (const path of before.keys()) if (!after.has(path)) out.push(path);
  return out.sort();
}

const cutShort = (cause?: unknown) =>
  new GitTransportError(
    'network',
    'The notebook’s download stopped before its end. The next sync tries again.',
    cause instanceof Error ? cause.message : undefined,
  );

const exportsDiffer = () =>
  new GitTransportError(
    'unlisted',
    'This repository is too large for GitHub to list, and its .gitattributes leaves files out of GitHub’s downloads (export-ignore or export-subst), so a browser can’t read it. Open it in the Mac or Android app.',
  );
