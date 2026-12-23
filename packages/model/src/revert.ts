/**
 * Reverting one change of a note (T21, A3, A81): a three-way merge that undoes what a version
 * changed and keeps every later edit (T50 Mac lane, A858): git notebooks revert an agent's edit
 * this way, in the apps and the local MCP.
 */
import { merge3, splitLines, type MergeConflict } from '@penmoss/core/diff';
import { frontmatterTagKeys, setBody, setTagKeys } from './history';
import { isBase, isBaseAttr } from './base';
import {
  handDescription,
  NOTE_META,
  readDescription,
  readTitle,
  setTitle,
  takeDescription,
} from './note';
import { isPropertyAttr } from './properties';
import type * as Y from '@y/y';
import { bodyMarkdown, mergedBodyDelta } from './markdown';
import {
  deleteItemFile,
  isItem,
  readItemFiles,
  writeItemAttachment,
  writeItemText,
  type ItemFile,
} from './item';

/** A file as one value to compare: its text, or its attachment, or absent. */
function fileValue(file: ItemFile | undefined): string | null {
  if (!file) return null;
  return file.kind === 'text' ? `t:${file.text}` : `a:${file.attachment}`;
}

/**
 * Undoes what a change did to a plugin item's files (PEN-297 T6): a file it added goes, one it
 * deleted comes back, and one it edited is merged by line, as a note's body is, with every
 * later edit kept. A file changed again since in a way that can't merge is kept and reported.
 */
function revertItemFiles(live: Y.Doc, before: Y.Doc, after: Y.Doc): RevertConflict[] {
  const conflicts: RevertConflict[] = [];
  const byPath = (doc: Y.Doc) => new Map(readItemFiles(doc).map((file) => [file.path, file]));
  const [was, became, now] = [byPath(before), byPath(after), byPath(live)];
  for (const path of new Set([...was.keys(), ...became.keys()])) {
    const [b, a, l] = [was.get(path), became.get(path), now.get(path)];
    if (fileValue(b) === fileValue(a)) continue;
    if (fileValue(l) === fileValue(a)) {
      if (!b) deleteItemFile(live, path);
      else if (b.kind === 'text') writeItemText(live, path, b.text);
      else writeItemAttachment(live, path, b.attachment);
      continue;
    }
    if (b?.kind === 'text' && a?.kind === 'text' && l?.kind === 'text') {
      const merged = merge3(splitLines(a.text), splitLines(l.text), splitLines(b.text));
      conflicts.push(
        ...merged.conflicts.map((conflict) => ({ ...conflict, part: 'body' as const })),
      );
      // Its last line keeps the ending it has now, a line break or none.
      const end = l.text === '' || l.text.endsWith('\n') ? '\n' : '';
      writeItemText(live, path, merged.lines.length > 0 ? `${merged.lines.join('\n')}${end}` : '');
      continue;
    }
    conflicts.push({
      part: 'body',
      at: 0,
      base: [path],
      ours: [path],
      theirs: [path],
    });
  }
  return conflicts;
}

interface RevertConflict extends MergeConflict {
  /** `body` (lines of markdown), `title`, a custom `property`, or a part of a `base`. */
  readonly part: 'body' | 'title' | 'property' | 'base';
}

/** A `meta` attribute that holds one part: its value, and its place (`o`) where it has one. */
function partOf(attr: unknown): { value: unknown; order: string | null } {
  if (attr === undefined || attr === null) return { value: null, order: null };
  const { o, ...rest } = attr as { o?: unknown };
  return typeof o === 'string' ? { value: rest, order: o } : { value: attr, order: null };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A part as a conflict shows it: `status: Done`, or nothing where it has none. */
function partLine(name: string, value: unknown): string[] {
  if (value === null) return [];
  const kept = typeof value === 'object' && 'v' in value ? value.v : value;
  return [`${name}: ${typeof kept === 'string' ? kept : JSON.stringify(kept)}`];
}

/**
 * Undoes what a change did to the note's custom properties (PEN-208) and a base's definition
 * (PEN-27), one `meta` attribute each: a part still as the change left it goes back, its place
 * too, and one changed again since is kept and reported.
 */
function revertParts(live: Y.Doc, before: Y.Doc, after: Y.Doc): RevertConflict[] {
  const conflicts: RevertConflict[] = [];
  const meta = live.get(NOTE_META);
  const [was, became] = [before.get(NOTE_META).getAttrs(), after.get(NOTE_META).getAttrs()] as [
    Record<string, unknown>,
    Record<string, unknown>,
  ];
  const bases = isBase(live);
  for (const attr of new Set([...Object.keys(was), ...Object.keys(became)])) {
    if (!isPropertyAttr(attr) && !(bases && isBaseAttr(attr))) continue;
    const [b, a, l] = [partOf(was[attr]), partOf(became[attr]), partOf(meta.getAttr(attr))];
    let { value, order } = l;
    if (!sameJson(b.value, a.value)) {
      if (sameJson(l.value, a.value)) value = b.value;
      else if (!sameJson(l.value, b.value)) {
        const name = attr.slice(attr.indexOf('/') + 1);
        conflicts.push({
          part: isPropertyAttr(attr) ? 'property' : 'base',
          at: 0,
          base: partLine(name, a.value),
          ours: partLine(name, l.value),
          theirs: partLine(name, b.value),
        });
        continue;
      }
    }
    if (order === null || (b.order !== null && order === a.order)) order = b.order;
    if (sameJson(value, l.value) && order === l.order) continue;
    if (value === null) {
      if (meta.hasAttr(attr)) meta.deleteAttr(attr);
    } else {
      const next = order === null ? value : { ...(value as object), o: order };
      meta.setAttr(attr, JSON.parse(JSON.stringify(next)));
    }
  }
  return conflicts;
}

export interface RevertResult {
  readonly conflicts: RevertConflict[];
}

/**
 * Undoes the change from `before` to `after` in `live` (A3): a three-way
 * merge with `after` as the base, `live` as ours and `before` as theirs. The
 * body merges by markdown line; where a later edit overlaps the change, the
 * later text is kept and the region is reported. The title merges as one
 * value, the frontmatter tags, properties and a base's parts one by one. Call inside a transaction.
 *
 * The merged body is applied block by block (`mergedBodyDelta`): a block one
 * of the three documents has as merged keeps its links and attributes; a
 * block the merge combined is parsed, its links resolved from them.
 */
export function revertChange(live: Y.Doc, before: Y.Doc, after: Y.Doc): RevertResult {
  const conflicts: RevertConflict[] = [];
  if (isItem(live)) conflicts.push(...revertItemFiles(live, before, after));

  const ours = splitLines(bodyMarkdown(live));
  const body = merge3(splitLines(bodyMarkdown(after)), ours, splitLines(bodyMarkdown(before)));
  conflicts.push(...body.conflicts.map((conflict) => ({ ...conflict, part: 'body' as const })));
  if (body.lines.join('\n') !== ours.join('\n')) {
    const merged = body.lines.length > 0 ? `${body.lines.join('\n')}\n` : '';
    // Blocks any of the three documents has as merged are kept as they are (links, widths).
    setBody(live, mergedBodyDelta(merged, [live, before, after]));
  }

  const [was, became, now] = [readTitle(before), readTitle(after), readTitle(live)];
  if (was !== became) {
    if (now === became) setTitle(live, was);
    else if (now !== was) {
      conflicts.push({ part: 'title', at: 0, base: [became], ours: [now], theirs: [was] });
    }
  }

  const [said, says] = [handDescription(before), handDescription(after)];
  if (said !== says) {
    const now = readDescription(live);
    if (now === readDescription(after)) takeDescription(live, before);
    else if (now !== readDescription(before)) {
      conflicts.push({
        part: 'property',
        at: 0,
        base: partLine('description', readDescription(after)),
        ours: partLine('description', now),
        theirs: partLine('description', readDescription(before)),
      });
    }
  }

  const tagsBefore = frontmatterTagKeys(before);
  const tagsAfter = frontmatterTagKeys(after);
  const tags = new Set(frontmatterTagKeys(live));
  for (const key of new Set([...tagsBefore, ...tagsAfter])) {
    const changed = tagsBefore.has(key) !== tagsAfter.has(key);
    // Only a tag the change touched, and only while it is still as the change left it.
    if (changed && tags.has(key) === tagsAfter.has(key)) {
      if (tagsBefore.has(key)) tags.add(key);
      else tags.delete(key);
    }
  }
  setTagKeys(live, tags);
  conflicts.push(...revertParts(live, before, after));
  return { conflicts };
}
