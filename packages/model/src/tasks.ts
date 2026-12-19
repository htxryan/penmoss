/**
 * Conflict-safe inline task toggling on a note's Yjs document (PEN-214):
 * - Mutates `taskItem` `checked` attribute or replaces `☐` ↔ `☑` in place inside `doc.transact`
 * - Never round-trips through markdown, so concurrent CRDT edits elsewhere in the note merge cleanly
 */
import { findCheckboxSymbol, type TaskKind } from '@penmoss/core/tasks';
import type * as Y from '@y/y';
import type { DeltaJson } from './delta';
import { NOTE_ROOT } from './replica';

export interface ToggleTaskTarget {
  /** 0-based task index as returned by `extractTasks`. */
  readonly index: number;
  /** Explicit target state; omit to flip the current state. */
  readonly checked?: boolean;
  /** Optional text guard to recover safely if another task was inserted above concurrently. */
  readonly expectedText?: string;
}

export interface ToggleTaskResult {
  readonly toggled: boolean;
  readonly index: number;
  readonly checked: boolean;
  readonly kind?: TaskKind;
  readonly text: string;
}

interface Candidate {
  readonly index: number;
  readonly kind: TaskKind;
  readonly checked: boolean;
  readonly text: string;
  readonly node: Y.Node;
  readonly glyphFrom?: number;
  readonly glyphTo?: number;
  readonly format?: Readonly<Record<string, Readonly<Record<string, unknown>> | null>>;
}

const TEXT_BLOCKS = new Set(['paragraph', 'heading']);
const SKIP_BLOCKS = new Set(['codeBlock']);

function nodeName(node: Y.Node): string | undefined {
  const name: unknown = (node as { name?: unknown }).name;
  return typeof name === 'string' ? name : undefined;
}

function childNodes(node: Y.Node): Y.Node[] {
  const ops = (node.toDelta().toJSON() as DeltaJson).children ?? [];
  const out: Y.Node[] = [];
  let offset = 0;
  for (const op of ops) {
    if (typeof op.insert === 'string') {
      offset += op.insert.length;
      continue;
    }
    const count = Array.isArray(op.insert) ? op.insert.length : 1;
    for (let i = 0; i < count; i++) {
      const child: unknown = node.get(offset + i);
      if (child && typeof child === 'object' && 'toDelta' in child) {
        out.push(child as Y.Node);
      }
    }
    offset += count;
  }
  return out;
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
  const ops = (node.toDelta().toJSON() as DeltaJson).children ?? [];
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
        if (child.name === 'hardBreak') {
          plain += ' ';
        } else if (child.name === 'wikilink') {
          const alias =
            typeof child.attrs?.['alias']?.value === 'string' ? child.attrs['alias'].value : '';
          const title =
            typeof child.attrs?.['title']?.value === 'string' ? child.attrs['title'].value : '';
          const target =
            typeof child.attrs?.['target']?.value === 'string' ? child.attrs['target'].value : '';
          plain += alias || title || target;
        }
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
 * Toggles a task in `doc` inside a single Yjs transaction without serialising markdown.
 */
export function toggleTaskInDoc(
  doc: Y.Doc,
  target: ToggleTaskTarget,
  origin: unknown = null,
): ToggleTaskResult {
  const candidates = collectCandidates(doc.get(NOTE_ROOT));
  let chosen: Candidate | undefined = candidates[target.index];
  if (target.expectedText !== undefined && (!chosen || chosen.text !== target.expectedText)) {
    const matches = candidates.filter((candidate) => candidate.text === target.expectedText);
    chosen = matches.length === 1 ? matches[0] : undefined;
  }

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
