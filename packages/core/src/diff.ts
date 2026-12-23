/**
 * Line diffs and three-way merges of markdown (T21): the history panel's
 * "what this version changed" and reverting an agent's edit (A3). No
 * dependencies, no DOM.
 *
 * `diffLines` is Myers' O((N+M)·D) algorithm after the common prefix and
 * suffix are trimmed, so an edit to a long note costs little.
 */
import { splitFrontmatter } from './frontmatter-fence';

export type DiffOp =
  | { readonly op: 'same'; readonly line: string }
  | { readonly op: 'add'; readonly line: string }
  | { readonly op: 'del'; readonly line: string };

/** A change to `base`: lines `start` to `end` (exclusive) replaced by `lines`. */
export interface Hunk {
  readonly start: number;
  readonly end: number;
  readonly lines: readonly string[];
}

/** The shortest edit script from `a` to `b`, as kept, deleted and added lines in order. */
export function diffLines(a: readonly string[], b: readonly string[]): DiffOp[] {
  return diffWithin(a, b, Infinity)!;
}

/**
 * `diffLines` over any sequence of strings (words, tokens), or null when it takes more than
 * `maxEdits` deletions and additions: the caller then treats the changed middle as one run. Memory
 * grows with the square of the edits, never with the length of what is compared.
 */
export function diffWithin(
  a: readonly string[],
  b: readonly string[],
  maxEdits: number,
): DiffOp[] | null {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }
  const middle = myers(
    a.slice(prefix, a.length - suffix),
    b.slice(prefix, b.length - suffix),
    maxEdits,
  );
  if (!middle) return null;
  const out: DiffOp[] = a.slice(0, prefix).map((line) => ({ op: 'same', line }));
  out.push(...middle);
  for (const line of a.slice(a.length - suffix)) out.push({ op: 'same', line });
  return out;
}

/**
 * Myers' algorithm. Each step's frontier is kept only over the diagonals that step can reach
 * (`-d - 1` to `d + 1`), so the trace for the walk back is O(D²), not O((N+M)·D).
 */
function myers(a: readonly string[], b: readonly string[], maxEdits: number): DiffOp[] | null {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m > maxEdits ? null : b.map((line) => ({ op: 'add', line }));
  if (m === 0) return n > maxEdits ? null : a.map((line) => ({ op: 'del', line }));
  const max = Math.min(n + m, maxEdits);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  /** The frontier before each step d, over diagonals -d-1 to d+1. */
  const trace: Int32Array[] = [];
  let found = false;
  for (let d = 0; d <= max && !found; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)
          ? v[offset + k + 1]!
          : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  if (!found) return null;
  // Walk back through the saved frontiers; step d's is read at diagonal k as `at(d, k)`.
  const at = (d: number, k: number) => trace[d]![k + d + 1]!;
  const ops: DiffOp[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const k = x - y;
    const prevK = k === -d || (k !== d && at(d, k - 1) < at(d, k + 1)) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : at(d, prevK);
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ op: 'same', line: a[--x]! });
      y--;
    }
    if (d === 0) break;
    if (x === prevX) ops.push({ op: 'add', line: b[--y]! });
    else ops.push({ op: 'del', line: a[--x]! });
  }
  while (x > 0 && y > 0) {
    ops.push({ op: 'same', line: a[--x]! });
    y--;
  }
  return ops.reverse();
}

/** The changes that turn `base` into `other`, as hunks in base order. */
export function hunks(base: readonly string[], other: readonly string[]): Hunk[] {
  const out: Hunk[] = [];
  let index = 0;
  let open: { start: number; end: number; lines: string[] } | null = null;
  for (const op of diffLines(base, other)) {
    if (op.op === 'same') {
      if (open) out.push(open);
      open = null;
      index++;
      continue;
    }
    open ??= { start: index, end: index, lines: [] };
    if (op.op === 'del') {
      open.end++;
      index++;
    } else open.lines.push(op.line);
  }
  if (open) out.push(open);
  return out;
}

/** A region both sides changed differently; the merge kept `ours`. */
export interface MergeConflict {
  /** The first line of the region in the merged text (0-based). */
  readonly at: number;
  readonly base: readonly string[];
  readonly ours: readonly string[];
  readonly theirs: readonly string[];
}

export interface MergeResult {
  readonly lines: string[];
  readonly conflicts: MergeConflict[];
}

/** `base[start, end)` with the given hunks (all inside that range) applied. */
function applyHunks(
  base: readonly string[],
  start: number,
  end: number,
  changes: readonly Hunk[],
): string[] {
  const out: string[] = [];
  let at = start;
  for (const hunk of changes) {
    out.push(...base.slice(at, hunk.start), ...hunk.lines);
    at = hunk.end;
  }
  out.push(...base.slice(at, end));
  return out;
}

/**
 * A three-way merge: the changes from `base` to `ours` and from `base` to
 * `theirs`, both applied. Where they touch the same lines (or insert at the
 * same place) and differ, `ours` is kept and the region is reported as a
 * conflict; identical changes on both sides are taken once.
 */
export function merge3(
  base: readonly string[],
  ours: readonly string[],
  theirs: readonly string[],
): MergeResult {
  const tagged = [
    ...hunks(base, ours).map((hunk) => ({ hunk, side: 'ours' as const })),
    ...hunks(base, theirs).map((hunk) => ({ hunk, side: 'theirs' as const })),
  ].sort((p, q) => p.hunk.start - q.hunk.start || (p.side === 'ours' ? -1 : 1));

  const lines: string[] = [];
  const conflicts: MergeConflict[] = [];
  let at = 0;
  let i = 0;
  while (i < tagged.length) {
    const first = tagged[i]!.hunk;
    let start = first.start;
    let end = first.end;
    const group = [tagged[i]!];
    i++;
    while (i < tagged.length) {
      const next = tagged[i]!.hunk;
      if (!(next.start < end || next.start === start)) break;
      group.push(tagged[i]!);
      end = Math.max(end, next.end);
      start = Math.min(start, next.start);
      i++;
    }
    lines.push(...base.slice(at, start));
    const mine = group.filter((entry) => entry.side === 'ours').map((entry) => entry.hunk);
    const other = group.filter((entry) => entry.side === 'theirs').map((entry) => entry.hunk);
    const oursText = applyHunks(base, start, end, mine);
    const theirsText = applyHunks(base, start, end, other);
    if (other.length === 0) lines.push(...oursText);
    else if (mine.length === 0) lines.push(...theirsText);
    else if (oursText.join('\n') === theirsText.join('\n')) lines.push(...oursText);
    else {
      conflicts.push({
        at: lines.length,
        base: base.slice(start, end),
        ours: oursText,
        theirs: theirsText,
      });
      lines.push(...oursText);
    }
    at = end;
  }
  lines.push(...base.slice(at));
  return { lines, conflicts };
}

/** Lines of a text (a trailing newline does not make an empty last line). */
export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/**
 * `+3 −1 lines`: how two versions' markdown differ, for a summary (A177).
 * It counts the body's lines of text, so a paragraph appended is one line
 * (not two with the blank line before it) and a five-line note is five
 * lines, whatever its frontmatter. When only the frontmatter differs it
 * says what: `Title changed`, `Tags and properties changed`.
 */
export function summarise(before: string, after: string): string {
  const was = versionParts(before);
  const now = versionParts(after);
  let added = 0;
  let removed = 0;
  for (const op of diffLines(was.body, now.body)) {
    if (op.op === 'add') added++;
    else if (op.op === 'del') removed++;
  }
  if (added > 0 || removed > 0) {
    return `+${added} −${removed} ${added + removed === 1 ? 'line' : 'lines'}`;
  }
  const parts = (['title', 'description', 'tags', 'properties'] as const).filter(
    (part) => was[part] !== now[part],
  );
  if (parts.length === 0) return 'No text changes';
  const words = [parts.slice(0, -1).join(', '), parts.at(-1)!].filter(Boolean).join(' and ');
  return `${words[0]!.toUpperCase()}${words.slice(1)} changed`;
}

/** A version's markdown as its title, tags and property lines and its body's non-blank lines. */
function versionParts(markdown: string): {
  title: string;
  description: string;
  tags: string;
  properties: string;
  body: string[];
} {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const title: string[] = [];
  const tags: string[] = [];
  const properties: string[] = [];
  const description: string[] = [];
  for (const line of splitLines(frontmatter)
    .slice(1)
    .filter((each) => each !== '---' && each !== '')) {
    if (line.startsWith('title:')) title.push(line);
    else if (line.startsWith('description:')) description.push(line);
    else if (line.startsWith('tags:')) tags.push(line);
    else properties.push(line);
  }
  return {
    title: title.join('\n'),
    description: description.join('\n'),
    tags: tags.join('\n'),
    properties: properties.join('\n'),
    body: splitLines(body).filter((line) => line.trim() !== ''),
  };
}

/** What a version changed, as History's row says it: the counts and a few words. */
export interface ChangeDescription {
  /** `summarise`'s words: `+3 −1 lines`, `Title changed`, `No text changes`. */
  readonly summary: string;
  /**
   * What the change was about (Ryan's review of #192, finding 13): `Added “Buy milk”`,
   * `Checked off “Call Sam”`, `Edited “Next up”`, or the headings it touched (`Next up,
   * Android`). '' when no line of the body changed.
   */
  readonly gist: string;
}

export function describeChange(before: string, after: string): ChangeDescription {
  return { summary: summarise(before, after), gist: gist(before, after) };
}

/** The longest a gist quotes of a line, in characters. */
const GIST_QUOTE = 60;

/** A markdown line as words: no list marker, task box, heading hashes, emphasis or link targets. */
function plainLine(line: string): string {
  return line
    .trim()
    .replace(/^(?:>\s*)+/, '')
    .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/^\[[ xX]\]\s+/, '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/(\*\*|__|~~|==|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const quote = (text: string) =>
  `“${text.length > GIST_QUOTE ? `${text.slice(0, GIST_QUOTE - 1).trimEnd()}…` : text}”`;

/** A task line's box: true when ticked, false when not, null for any other line. */
function taskState(line: string): boolean | null {
  const match = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/.exec(line);
  return match ? match[1] !== ' ' : null;
}

const isImage = (line: string) => /^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(line);
const headingOf = (line: string) => (/^#{1,6}\s/.test(line) ? plainLine(line) : null);

/**
 * A few words on what changed between two versions' bodies (Ryan's review of #192, finding 13):
 * one line added, removed or edited is quoted; a task ticked is "Checked off"; a change across
 * several sections names their headings. '' when the body is the same.
 */
export function gist(before: string, after: string): string {
  const ops = diffLines(versionParts(before).body, versionParts(after).body);
  const added = ops.filter((op) => op.op === 'add').map((op) => op.line);
  const removed = ops.filter((op) => op.op === 'del').map((op) => op.line);
  if (added.length === 0 && removed.length === 0) return '';

  if (added.length === 1 && removed.length === 1) {
    const now = added[0]!;
    const was = removed[0]!;
    const ticked = taskState(now);
    const unticked = taskState(was);
    if (ticked !== null && unticked !== null && plainLine(now) === plainLine(was)) {
      if (ticked && !unticked) return `Checked off ${quote(plainLine(now))}`;
      if (!ticked && unticked) return `Unchecked ${quote(plainLine(now))}`;
    }
    return plainLine(now) ? `Edited ${quote(plainLine(now))}` : 'Edited a line';
  }

  // The sections the change touched, by the heading above each changed line (or its own).
  const sections: string[] = [];
  let heading: string | null = null;
  for (const op of ops) {
    const own = headingOf(op.line);
    if (op.op !== 'del' && own !== null) heading = own;
    if (op.op === 'same') continue;
    const section = own ?? heading;
    if (section && !sections.includes(section)) sections.push(section);
  }
  if (sections.length > 1) {
    const shown = sections.slice(0, 3).join(', ');
    return sections.length > 3 ? `${shown} and ${sections.length - 3} more` : shown;
  }

  const verb = removed.length === 0 ? 'Added' : added.length === 0 ? 'Removed' : 'Edited';
  const lines = added.length === 0 ? removed : added;
  if (lines.length === 1 && isImage(lines[0]!)) {
    return verb === 'Added' ? 'Added an image' : 'Removed an image';
  }
  const first = lines.map(plainLine).find((text) => text !== '');
  if (!first) return `${verb} ${lines.length === 1 ? 'a line' : `${lines.length} lines`}`;
  const more = lines.length - 1;
  return more > 0 ? `${verb} ${quote(first)} and ${more} more` : `${verb} ${quote(first)}`;
}
