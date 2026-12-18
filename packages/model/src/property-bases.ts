/**
 * A property's rename in the bases that name it (PEN-377): a base note's definition, and the
 * ```base blocks written in notes (PEN-375), each with the log its Undo needs.
 */
import { baseYaml, parseBaseYaml, renameInBase, type BaseDefinition } from '@penmoss/core/bases';
import type * as Y from '@y/y';
import { readBase, writeBase } from './base';
import { rewriteCodeBlocks } from './code-blocks';

/** Enough to put a base back: its definition, or its blocks' text, before and after. */
export interface BaseEditLog {
  readonly base?: { readonly before: BaseDefinition; readonly after: BaseDefinition };
  readonly blocks?: ReadonlyArray<{ readonly before: string; readonly after: string }>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Renames `from` to `to` in a base note's definition; null when it doesn't name it. */
export function renamePropertyInBaseNote(doc: Y.Doc, from: string, to: string): BaseEditLog | null {
  const before = readBase(doc);
  const next = renameInBase(before, from, to);
  if (!next) return null;
  writeBase(doc, next);
  return { base: { before, after: readBase(doc) } };
}

/** Renames `from` to `to` in a note's ```base blocks; one it can't read stays as it is. */
export function renamePropertyInBaseBlocks(
  doc: Y.Doc,
  from: string,
  to: string,
): BaseEditLog | null {
  const blocks: Array<{ before: string; after: string }> = [];
  rewriteCodeBlocks(doc, 'base', (yaml) => {
    const parsed = parseBaseYaml(yaml, () => 'view');
    if (parsed.problems.length) return null;
    const next = renameInBase(parsed.definition, from, to);
    if (!next) return null;
    const after = baseYaml(next);
    blocks.push({ before: yaml, after });
    return after;
  });
  return blocks.length ? { blocks } : null;
}

/**
 * Undo of a rename in a base: its definition, or each block still as the rename left it, as it
 * was. True when it put anything back.
 */
export function revertBaseEdit(doc: Y.Doc, log: BaseEditLog): boolean {
  let reverted = false;
  if (log.base && same(readBase(doc), log.base.after)) {
    writeBase(doc, log.base.before);
    reverted = true;
  }
  if (log.blocks?.length) {
    const left = [...log.blocks];
    reverted =
      rewriteCodeBlocks(doc, 'base', (text) => {
        const at = left.findIndex((block) => block.after === text);
        if (at < 0) return null;
        return left.splice(at, 1)[0]!.before;
      }) > 0 || reverted;
  }
  return reverted;
}
