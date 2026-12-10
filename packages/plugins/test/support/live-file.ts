/**
 * A reference client of the live-files API (A1869): one file open in an editor, edited live with
 * others and agents (PEN-297 T6; Pages' Source used it until PEN-334). The host
 * holds the truth (the item's Yjs) and numbers each change to the file; this side sends its own
 * changes against the number it has seen, one batch at a time, and maps everything it hasn't
 * sent yet over each change it hears, so nobody's typing is lost or doubled.
 */
import { ChangeSet, Text } from '@codemirror/state';

/** The part of `window.penmoss` a live file uses. */
export interface Bridge {
  call(method: string, params?: unknown): Promise<unknown>;
}

/** `item.file.changed`: someone else's change, or the file gone. */
export type FileEvent =
  | {
      readonly path: string;
      readonly version: number;
      readonly change: readonly [number, number, string];
    }
  | { readonly path: string; readonly deleted: true };

/** A change set as the host takes it: each replacement, in order, in the old text's offsets. */
function changeList(changes: ChangeSet): [number, number, string][] {
  const out: [number, number, string][] = [];
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    out.push([fromA, toA, inserted.toString()]);
  });
  return out;
}

export class LiveFile {
  /** The host's number for the text this side knows it has. */
  private version = 0;
  /** That text's length, for making the host's changes into change sets. */
  private length = 0;
  /** Sent, not yet answered. */
  private sending: ChangeSet | null = null;
  /** Made here since, not yet sent. */
  private waiting: ChangeSet | null = null;
  private closed = false;

  constructor(
    private readonly bridge: Bridge,
    readonly path: string,
    /** Shows someone else's change in the editor, as a change set on what it shows now. */
    private readonly apply: (changes: ChangeSet) => void,
    /** The file can't be followed any more (deleted, or the host lost count): open it again. */
    private readonly lost: (why: 'deleted' | 'resync') => void,
  ) {}

  /** Opens the file: its text now. */
  async open(): Promise<string> {
    const opened = (await this.bridge.call('item.files.open', { path: this.path })) as {
      text: string;
      version: number;
    };
    this.version = opened.version;
    this.length = opened.text.length;
    return opened.text;
  }

  /** An edit made here. */
  local(changes: ChangeSet): void {
    if (this.closed || changes.empty) return;
    this.waiting = this.waiting ? this.waiting.compose(changes) : changes;
    this.send();
  }

  /** Whether everything made here has reached the host. */
  get settled(): boolean {
    return !this.sending && !this.waiting;
  }

  /** A change the host heard from someone else (or the file deleted). */
  remote(event: FileEvent): void {
    if (this.closed || event.path !== this.path) return;
    if ('deleted' in event) {
      this.close();
      this.lost('deleted');
      return;
    }
    if (event.version !== this.version + 1) {
      this.close();
      this.lost('resync');
      return;
    }
    const [from, to, insert] = event.change;
    let theirs = ChangeSet.of({ from, to, insert }, this.length);
    this.version = event.version;
    this.length = theirs.newLength;
    // Theirs comes after what was sent and what waits; those now come after theirs.
    if (this.sending) {
      const sent = this.sending;
      this.sending = sent.map(theirs, true);
      theirs = theirs.map(sent);
    }
    if (this.waiting) {
      const waiting = this.waiting;
      this.waiting = waiting.map(theirs, true);
      theirs = theirs.map(waiting);
    }
    this.apply(theirs);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    void this.bridge.call('item.files.close', { path: this.path }).catch(() => undefined);
  }

  private send(): void {
    if (this.sending || !this.waiting || this.closed) return;
    const changes = this.waiting;
    this.sending = changes;
    this.waiting = null;
    void this.bridge
      .call('item.files.change', {
        path: this.path,
        version: this.version,
        changes: changeList(changes),
      })
      .then(
        (answer) => {
          const result = answer as { version: number; stale?: boolean };
          const sent = this.sending;
          this.sending = null;
          if (result.stale) {
            // The host had heard of changes this side hadn't yet; by now it has (they come
            // first on the port), and what was sent is mapped over them: send it again.
            if (sent) this.waiting = this.waiting ? sent.compose(this.waiting) : sent;
          } else if (sent) {
            this.version = result.version;
            this.length = sent.newLength;
          }
          this.send();
        },
        () => {
          this.sending = null;
          this.close();
          this.lost('resync');
        },
      );
  }
}

/** A file's text as CodeMirror keeps it. */
export function textOf(text: string): Text {
  return Text.of(text.split(/\r\n?|\n/));
}
