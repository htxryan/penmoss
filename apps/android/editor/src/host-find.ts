/**
 * Find and Replace on the phone (PEN-360, ED18): the app's find bar sends `find`, `findStep`,
 * `findReplace` and `findClose`, and the page searches as the Mac and the web do, with the
 * editor's find (`@penmoss/editor`'s `FindTarget`) over the note, or over the read-only
 * Markdown source while it shows. It answers `found` after each change.
 */
import { editorFindTarget, sourceFindTarget, type FindTarget } from '@penmoss/editor';
import type { FromEditor } from './from-editor';
import { BRIDGE_VERSION } from './protocol-basics';
import type { OpenNote } from './host-support';
import type { ToEditor } from './to-editor';

type FindMessage = Extract<
  ToEditor,
  { readonly type: 'find' | 'findStep' | 'findReplace' | 'findClose' }
>;

/** The open note's find: its target, for the note or its source as it showed when made. */
interface Finding {
  readonly open: OpenNote;
  readonly source: boolean;
  readonly target: FindTarget;
  off: () => void;
  /** What was last sent, so an unchanged summary is not sent again. */
  sent: string;
}

export class PageFind {
  private finding: Finding | null = null;

  constructor(
    private readonly current: () => OpenNote | null,
    /** The Markdown source's text while it shows. */
    private readonly sourceBody: () => HTMLElement | null,
    private readonly post: (message: FromEditor) => void,
  ) {}

  handle(message: FindMessage): void {
    if (message.type === 'findClose') {
      if (this.finding?.open.noteId === message.noteId) this.close();
      return;
    }
    const finding = this.targetFor(message.noteId);
    if (!finding) return;
    const { target } = finding;
    if (message.type === 'find') {
      const { query, matchCase, wholeWord, regex } = message;
      target.search(query, { matchCase, wholeWord, regex });
    } else if (message.type === 'findStep') target.step(message.forward ? 1 : -1);
    else if (message.all) target.replaceAll(message.replacement);
    else target.replace(message.replacement);
    this.report(finding, true);
  }

  /** The note closed, or another opened: its matches go. */
  close(): void {
    const finding = this.finding;
    if (!finding) return;
    this.finding = null;
    finding.off();
    finding.target.close();
  }

  /** The target for the open note as it shows now (note or source), made again when that changed. */
  private targetFor(noteId: string): Finding | null {
    const open = this.current();
    if (!open || open.noteId !== noteId) return null;
    const source = open.sourceOff !== null;
    const was = this.finding;
    if (was && was.open === open && was.source === source) return was;
    this.close();
    let target: FindTarget;
    if (source) {
      // The phone's source is read-only (ED17): it is searched, never replaced in.
      target = sourceFindTarget(this.sourceBody, () => undefined, false);
    } else {
      const editor = open.collab?.editor;
      if (!editor || editor.isDestroyed) return null;
      target = editorFindTarget(editor);
    }
    const finding: Finding = { open, source, target, off: () => undefined, sent: '' };
    finding.off = target.subscribe(() => this.report(finding, false));
    this.finding = finding;
    return finding;
  }

  /** Sends `found` when it says something new, or always in answer to a message. */
  private report(finding: Finding, always: boolean): void {
    if (this.finding !== finding) return;
    const { pattern, count, replaceable, current } = finding.target.summary();
    const message = {
      v: BRIDGE_VERSION,
      type: 'found',
      noteId: finding.open.noteId,
      pattern,
      count,
      replaceable,
      current,
      editable: finding.target.editable,
    } as const;
    const text = JSON.stringify(message);
    if (!always && finding.sent === text) return;
    finding.sent = text;
    this.post(message);
  }
}
