/**
 * Tasks across notes (PEN-214): extract every GFM checklist item (`taskItem`) and every
 * stacked checkbox line symbol (`☐` / `☑`, A1678) from a note's ProseMirror JSON without
 * markdown serialisation (A1805). Shared by IndexedDB records, git-notebook, MCP, CLI,
 * Web/Mac, and Android.
 */
import { docInlineText, type DocJson } from './doc-json.js';
import { glyphKey, withoutLeadingSymbols } from './line-symbols.js';
import { dueIn } from './task-due.js';

export type TaskKind = 'taskItem' | 'symbol';
export type TaskStatusFilter = 'open' | 'completed' | 'all';

export interface ExtractedTask {
  /** 0-based document order of the task within the note. */
  readonly index: number;
  readonly kind: TaskKind;
  readonly checked: boolean;
  /**
   * Plain text of the task line (without its leading checkbox glyph), its due date in it:
   * `taskDue` and `taskWords` (`./task-due`) tell them apart.
   */
  readonly text: string;
  /** The date in its text is inline code (`📅 2026-12-24` as an example), so not its due date. */
  readonly codeDate?: true;
  /** Nearest preceding heading text, if any. */
  readonly heading?: string;
}

export interface CheckboxSymbolMatch {
  readonly checked: boolean;
  /** UTF-16 offset where the checkbox glyph starts in the block's text. */
  readonly from: number;
  /** UTF-16 offset immediately after the checkbox glyph (excluding trailing space). */
  readonly to: number;
  /** UTF-16 offset immediately after the checkbox glyph and its following space, if any. */
  readonly after: number;
}

const CHECKBOX_GLYPH = '☐';
const CHECKED_GLYPH = '☑';
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const MAX_GLYPH_CHARS = 16;

/**
 * Finds a leading stacked checkbox symbol (`☐` or `☑`) in a block's leading symbol run.
 * Works regardless of the reader's custom `symbols.list`, matching any leading run of
 * space-separated non-letter/non-digit glyphs (up to 16 UTF-16 code units each).
 */
export function findCheckboxSymbol(text: string): CheckboxSymbolMatch | null {
  if (!text) return null;
  let at = 0;
  while (at < text.length) {
    const space = text.indexOf(' ', at);
    const end = space === -1 ? text.length : space;
    const len = end - at;
    if (len === 0 || len > MAX_GLYPH_CHARS) break;
    const token = text.slice(at, end);
    if (LETTER_OR_DIGIT.test(token)) break;
    const key = glyphKey(token);
    if (key === CHECKBOX_GLYPH || key === CHECKED_GLYPH) {
      return {
        checked: key === CHECKED_GLYPH,
        from: at,
        to: end,
        after: space === -1 ? end : space + 1,
      };
    }
    if (space === -1) break;
    at = space + 1;
  }
  return null;
}

/** Plain text of a single ProseMirror JSON subtree (inline text + wikilink labels). */
function inlineText(node: DocJson): string {
  return docInlineText(node, { hardBreak: ' ', recurse: true });
}

/** The field a task's line adds when its only date is inline code. */
function codeDateOf(block: DocJson, text: string): { readonly codeDate?: true } {
  if (!dueIn(text)) return {};
  const prose = (block.content ?? []).filter(
    (child) => !child.marks?.some((mark) => mark.type === 'code'),
  );
  return dueIn(inlineText({ ...block, content: prose })) ? {} : { codeDate: true };
}

const TEXT_BLOCKS = new Set(['paragraph', 'heading']);
const SKIP_BLOCKS = new Set(['codeBlock']);

function cleanTaskText(raw: string): string {
  const match = findCheckboxSymbol(raw);
  const stripped = match ? raw.slice(0, match.from) + raw.slice(match.after) : raw;
  return stripped.replace(/\s+/g, ' ').trim();
}

/**
 * Extracts every GFM checklist item and stacked checkbox symbol (`☐` / `☑`) from `doc`
 * in exact document order.
 */
export function extractTasks(doc: DocJson): ExtractedTask[] {
  const tasks: ExtractedTask[] = [];
  let currentHeading: string | undefined;

  const visit = (node: DocJson, skipOwnSymbol = false) => {
    const type = node.type;
    if (type && SKIP_BLOCKS.has(type)) return;

    if (type === 'taskItem') {
      const checked = node.attrs?.['checked'] === true;
      const children = node.content ?? [];
      const firstBlock = children.find((child) => child.type && TEXT_BLOCKS.has(child.type));
      const text = firstBlock ? cleanTaskText(inlineText(firstBlock)) : '';
      tasks.push({
        index: tasks.length,
        kind: 'taskItem',
        checked,
        text,
        ...(firstBlock ? codeDateOf(firstBlock, text) : {}),
        ...(currentHeading ? { heading: currentHeading } : {}),
      });
      for (const child of children) {
        visit(child, child === firstBlock);
      }
      return;
    }

    if (type === 'heading') {
      const raw = inlineText(node);
      const match = !skipOwnSymbol ? findCheckboxSymbol(raw) : null;
      if (match) {
        tasks.push({
          index: tasks.length,
          kind: 'symbol',
          checked: match.checked,
          text: cleanTaskText(raw),
          ...codeDateOf(node, raw),
          ...(currentHeading ? { heading: currentHeading } : {}),
        });
      }
      const cleanHeading = withoutLeadingSymbols(raw).trim();
      if (cleanHeading) currentHeading = cleanHeading;
      return;
    }

    if (type && TEXT_BLOCKS.has(type)) {
      if (!skipOwnSymbol) {
        const raw = inlineText(node);
        const match = findCheckboxSymbol(raw);
        if (match) {
          tasks.push({
            index: tasks.length,
            kind: 'symbol',
            checked: match.checked,
            text: cleanTaskText(raw),
            ...codeDateOf(node, raw),
            ...(currentHeading ? { heading: currentHeading } : {}),
          });
        }
      }
      return;
    }

    for (const child of node.content ?? []) visit(child, false);
  };

  visit(doc);
  return tasks;
}

/** Whether a task matches status + free-text query filters. */
export function matchesTaskFilter(
  task: {
    readonly checked: boolean;
    readonly text: string;
    readonly heading?: string;
    readonly noteTitle?: string;
  },
  filter: { readonly status?: TaskStatusFilter | undefined; readonly query?: string | undefined },
): boolean {
  const status = filter.status ?? 'open';
  if (status === 'open' && task.checked) return false;
  if (status === 'completed' && !task.checked) return false;
  const q = filter.query?.trim().toLowerCase();
  if (!q) return true;
  return (
    task.text.toLowerCase().includes(q) ||
    (task.heading?.toLowerCase().includes(q) ?? false) ||
    (task.noteTitle?.toLowerCase().includes(q) ?? false)
  );
}
