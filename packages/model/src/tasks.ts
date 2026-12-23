/**
 * Conflict-safe inline changes to a task on a note's Yjs document: its tick (PEN-214) and its due
 * date (PEN-434).
 * - Mutates `taskItem` `checked` attribute or replaces `☐` ↔ `☑` in place inside `doc.transact`
 * - A due date changes only its own characters in the task's line
 * - Never round-trips through markdown, so concurrent CRDT edits elsewhere in the note merge cleanly
 */
import { dueIn, placedDueEdits, type InlinePiece } from '@penmoss/core/task-due';
import { findCheckboxSymbol, type TaskKind } from '@penmoss/core/tasks';
import type * as Y from '@y/y';
import { childNodes, deltaAttr, nodeName, type DeltaJson } from './delta';
import { NOTE_ROOT } from './replica';

interface TaskTarget {
  /** 0-based task index as returned by `extractTasks`. */
  readonly index: number;
  /** Optional text guard to recover safely if another task was inserted above concurrently. */
  readonly expectedText?: string;
}

export interface ToggleTaskTarget extends TaskTarget {
  /** Explicit target state; omit to flip the current state. */
  readonly checked?: boolean;
}

export interface ToggleTaskResult {
  readonly toggled: boolean;
  readonly index: number;
  readonly checked: boolean;
  readonly kind?: TaskKind;
  readonly text: string;
}

export interface SetTaskDueTarget extends TaskTarget {
  /** `2026-12-24`, or null for none. */
  readonly due: string | null;
}

export interface SetTaskDueResult {
  /** False when no task matched, or it had this date already. */
  readonly changed: boolean;
  readonly index: number;
  /** Absent when no task matched. */
  readonly kind?: TaskKind;
  readonly checked: boolean;
  /** The task's text as it is now, its date in it: the next change's `expectedText`. */
  readonly text: string;
  readonly due: string | null;
  /** The date it had. */
  readonly previous: string | null;
}

interface Candidate {
  readonly index: number;
  readonly kind: TaskKind;
  readonly checked: boolean;
  readonly text: string;
  readonly node: Y.Node;
  /** The textblock its text is in; none for an item that starts with another block. */
  readonly line?: Y.Node | undefined;
  readonly glyphFrom?: number;
  readonly glyphTo?: number;
  readonly format?: Readonly<Record<string, Readonly<Record<string, unknown>> | null>>;
}

const TEXT_BLOCKS = new Set(['paragraph', 'heading']);
const SKIP_BLOCKS = new Set(['codeBlock']);

/** A textblock's runs and inline nodes, read deep: a shallow delta leaves out a link's words. */
const lineRuns = (line: Y.Node): readonly DeltaJson[] =>
  (line.toDeltaDeep().toJSON() as DeltaJson).children ?? [];

/** A wikilink's words as `extractTasks` reads them; '' for any other node. */
function wikilinkText(node: DeltaJson): string {
  if (node.name !== 'wikilink') return '';
  const attr = (name: string) => {
    const value = deltaAttr(node, name);
    return typeof value === 'string' ? value : '';
  };
  return attr('alias') || attr('title') || attr('target');
}

/**
 * Reads a textblock's plain text and the exact Y.Node child-index offset for each text character
 * (skipping inline non-string embeds cleanly), plus the formatting at each run.
 */
function readBlockText(node: Y.Node): {
  readonly plain: string;
  readonly leadingRuns: readonly {
    readonly plainStart: number;
    readonly nodeOffset: number;
    readonly text: string;
    readonly format: Readonly<Record<string, Readonly<Record<string, unknown>> | null>>;
  }[];
} {
  const ops = lineRuns(node);
  let plain = '';
  let nodeOffset = 0;
  const leadingRuns: Array<{
    plainStart: number;
    nodeOffset: number;
    text: string;
    format: Readonly<Record<string, Readonly<Record<string, unknown>> | null>>;
  }> = [];

  for (const op of ops) {
    if (typeof op.insert === 'string') {
      leadingRuns.push({
        plainStart: plain.length,
        nodeOffset,
        text: op.insert,
        format: op.format ?? {},
      });
      plain += op.insert;
      nodeOffset += op.insert.length;
    } else if (Array.isArray(op.insert)) {
      for (const child of op.insert) {
        plain += child.name === 'hardBreak' ? ' ' : wikilinkText(child);
        nodeOffset += 1;
      }
    } else {
      nodeOffset += 1;
    }
  }
  return { plain, leadingRuns };
}

function cleanTaskText(raw: string): string {
  const match = findCheckboxSymbol(raw);
  const stripped = match ? raw.slice(0, match.from) + raw.slice(match.after) : raw;
  return stripped.replace(/\s+/g, ' ').trim();
}

function collectCandidates(root: Y.Node): Candidate[] {
  const candidates: Candidate[] = [];

  const visit = (node: Y.Node, skipOwnSymbol = false) => {
    const name = nodeName(node);
    if (name && SKIP_BLOCKS.has(name)) return;

    if (name === 'taskItem') {
      const checked = node.getAttr('checked') === true;
      const children = childNodes(node);
      const firstBlock = children.find((child) => {
        const childType = nodeName(child);
        return childType !== undefined && TEXT_BLOCKS.has(childType);
      });
      const text = firstBlock ? cleanTaskText(readBlockText(firstBlock).plain) : '';
      candidates.push({
        index: candidates.length,
        kind: 'taskItem',
        checked,
        text,
        node,
        line: firstBlock,
      });
      for (const child of children) {
        visit(child, child === firstBlock);
      }
      return;
    }

    if (name && TEXT_BLOCKS.has(name)) {
      if (!skipOwnSymbol) {
        const { plain, leadingRuns } = readBlockText(node);
        const match = findCheckboxSymbol(plain);
        if (match) {
          // Map the glyph's plain-text offset back to its exact Y.Node child offset.
          const run = leadingRuns.find(
            (r) => match.from >= r.plainStart && match.to <= r.plainStart + r.text.length,
          );
          if (run) {
            const delta = match.from - run.plainStart;
            candidates.push({
              index: candidates.length,
              kind: 'symbol',
              checked: match.checked,
              text: cleanTaskText(plain),
              node,
              line: node,
              glyphFrom: run.nodeOffset + delta,
              glyphTo: run.nodeOffset + delta + (match.to - match.from),
              format: run.format,
            });
          }
        }
      }
      return;
    }

    for (const child of childNodes(node)) {
      visit(child, false);
    }
  };

  visit(root);
  return candidates;
}

/**
 * The task `target` names: the one at its index, or with an `expectedText` that isn't there, the
 * only one with that text.
 */
function findTask(doc: Y.Doc, target: TaskTarget): Candidate | undefined {
  const candidates = collectCandidates(doc.get(NOTE_ROOT));
  const chosen = candidates[target.index];
  if (target.expectedText === undefined || chosen?.text === target.expectedText) return chosen;
  const matches = candidates.filter((candidate) => candidate.text === target.expectedText);
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * Toggles a task in `doc` inside a single Yjs transaction without serialising markdown.
 */
export function toggleTaskInDoc(
  doc: Y.Doc,
  target: ToggleTaskTarget,
  origin: unknown = null,
): ToggleTaskResult {
  const chosen = findTask(doc, target);
  if (!chosen) {
    return {
      toggled: false,
      index: target.index,
      checked: false,
      text: target.expectedText ?? '',
    };
  }

  const next = target.checked ?? !chosen.checked;
  if (next === chosen.checked) {
    return {
      toggled: false,
      index: chosen.index,
      checked: chosen.checked,
      kind: chosen.kind,
      text: chosen.text,
    };
  }

  doc.transact(() => {
    if (chosen.kind === 'taskItem') {
      chosen.node.setAttr('checked', next);
    } else if (chosen.glyphFrom !== undefined && chosen.glyphTo !== undefined) {
      chosen.node.delete(chosen.glyphFrom, chosen.glyphTo - chosen.glyphFrom);
      chosen.node.insert(chosen.glyphFrom, next ? '☑' : '☐', chosen.format ?? {});
    }
  }, origin);

  return {
    toggled: true,
    index: chosen.index,
    checked: next,
    kind: chosen.kind,
    text: chosen.text,
  };
}

/** A textblock's runs and inline nodes, as `placedDueEdits` reads them, and each run's marks. */
function piecesOf(
  line: Y.Node,
): (InlinePiece & { readonly format?: NonNullable<Candidate['format']> })[] {
  return lineRuns(line).flatMap((op) => {
    if (typeof op.insert === 'string') {
      const format = op.format ?? {};
      return [{ text: op.insert, size: op.insert.length, code: Boolean(format['code']), format }];
    }
    if (!Array.isArray(op.insert)) return [{ text: '', size: 1 }];
    return op.insert.map((child) => ({
      text: child.name === 'hardBreak' ? '\n' : wikilinkText(child),
      size: 1,
    }));
  });
}

/** The due date the line of `pieces` has: one in code is an example. */
const dueOfPieces = (pieces: readonly InlinePiece[]): string | null =>
  dueIn(pieces.map((piece) => (piece.code ? '' : piece.text)).join(''))?.date ?? null;

/** Sets, changes or removes (null) a task's due date in `doc`, in one Yjs transaction. */
export function setTaskDueInDoc(
  doc: Y.Doc,
  target: SetTaskDueTarget,
  origin: unknown = null,
): SetTaskDueResult {
  const chosen = findTask(doc, target);
  const line = chosen?.line;
  if (!chosen || !line) {
    return {
      changed: false,
      index: target.index,
      checked: false,
      text: target.expectedText ?? '',
      due: null,
      previous: null,
    };
  }
  const pieces = piecesOf(line);
  const previous = dueOfPieces(pieces);
  const edits = placedDueEdits(pieces, target.due);
  if (edits.length > 0) {
    doc.transact(() => {
      for (const { from, to, insert } of edits) {
        // A changed date keeps the marks it had; a new one has none.
        let format: Candidate['format'] = {};
        let at = 0;
        for (const piece of pieces) {
          if (from < to && from >= at && from < at + piece.size) format = piece.format ?? {};
          at += piece.size;
        }
        if (to > from) line.delete(from, to - from);
        if (insert) line.insert(from, insert, format);
      }
    }, origin);
  }
  return {
    changed: edits.length > 0,
    index: chosen.index,
    kind: chosen.kind,
    checked: chosen.checked,
    text: cleanTaskText(readBlockText(line).plain),
    due: target.due,
    previous,
  };
}
