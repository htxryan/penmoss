/**
 * Title Case, as Penmoss writes it (A938, amended by PEN-137, N16–N18): every title, button,
 * switch or row label, tab, legend, section heading, field label, dialog title (confirmation
 * questions included) and state name. Articles, conjunctions and short prepositions stay lower
 * case unless they come first or last, or follow a colon ("Move to Folder", "Search by Meaning",
 * "Keep at Most"); a verb's particle is capitalised ("Sign In with GitHub"). Words that are code
 * or a name written its own way (penmoss, MCP, GitHub, ⌘K) keep their spelling. Only full
 * sentences, hints and body copy stay in sentence case.
 *
 * The Mac's and the web's checks (`settings-title-case.spec.ts`, `confirm-title-case.test.ts`)
 * and the analytics copy test use this; Android's `TitleCase.kt` follows the same rule.
 */

/** Words kept lower case in the middle of a title. */
export const SHORT_WORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'nor',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'into',
  'of',
  'on',
  'per',
  'to',
  'with',
]);

/** Verbs whose particle is capitalised: "Sign In", "Turn Off", "Back Up". */
export const PARTICLE_VERBS: ReadonlySet<string> = new Set([
  'sign',
  'signed',
  'log',
  'logged',
  'turn',
  'turned',
  'set',
  'back',
  'opt',
  'check',
  'zoom',
]);
/** The particles such a verb takes. */
export const PARTICLES: ReadonlySet<string> = new Set(['in', 'on', 'off', 'up', 'out']);

const OWN_SPELLINGS: ReadonlySet<string> = new Set([
  'penmoss',
  'iOS',
  'macOS',
  'npm',
  'git',
  'pnpm',
  'gh',
  'adb',
]);

/** A word written its own way: code, a command, a name with inner capitals, a shortcut. */
function keepsSpelling(raw: string): boolean {
  const word = raw.replace(/^[(“"‘'[]+/u, '');
  return (
    /^[^\p{L}]/u.test(word) || // a number, a symbol (⌘K, ~/.codex), a placeholder ({device}, $x)
    /\p{Lu}/u.test(word.slice(1)) || // GitHub, macOS, MCP, iOS
    /[./_~]/.test(word.replace(/[.…:,;!?)]+$/, '')) || // config.toml, ~/.penmoss, e.g., i.e.
    OWN_SPELLINGS.has(word)
  );
}

function capitalise(word: string): string {
  // Each part of a hyphenated word: "Sans-Serif", "To-Do", "Wi-Fi".
  return word
    .split('-')
    .map((part) => {
      const lead = /^[^\p{L}]*/u.exec(part)![0];
      const rest = part.slice(lead.length);
      return rest ? lead + rest[0]!.toUpperCase() + rest.slice(1) : part;
    })
    .join('-');
}

function bare(word: string): string {
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();
}

/** `text` in Title Case. */
export function titleCase(text: string): string {
  const words = text.split(/(\s+)/);
  const indices = words.flatMap((word, index) => (/\S/.test(word) ? [index] : []));
  const first = indices[0];
  const last = indices.at(-1);
  return words
    .map((word, index) => {
      if (!/\S/.test(word)) return word;
      if (keepsSpelling(word)) return word;
      const position = indices.indexOf(index);
      const before = position > 0 ? words[indices[position - 1]!]! : '';
      const afterColon = /[:—–]$/.test(before) || before === '—' || before === '–';
      const key = bare(word);
      const isShort =
        SHORT_WORDS.has(key) && /^[\p{L}]+[.…:,;!?)]*$/u.test(word.replace(/^[“"(]/, ''));
      const particle = PARTICLES.has(key) && PARTICLE_VERBS.has(bare(before));
      if (isShort && index !== first && index !== last && !afterColon && !particle) {
        return word.toLowerCase();
      }
      return capitalise(word);
    })
    .join('');
}

/** Whether `text` is in Title Case by the rule above. */
export function isTitleCase(text: string): boolean {
  return titleCase(text) === text;
}

/** Why `text` is not in Title Case: the first word that breaks the rule, or null. */
export function titleCaseProblem(text: string): string | null {
  const want = titleCase(text);
  if (want === text) return null;
  const have = text.split(/\s+/);
  const should = want.split(/\s+/);
  const index = have.findIndex((word, i) => word !== should[i]);
  return `"${have[index]}" should be "${should[index]}" in "${text}"`;
}

export interface TitleCaseAuditFinding {
  readonly text: string;
  readonly words: readonly string[];
  readonly suggestion: string;
}

/**
 * Whether a rendered UI label is a title (and so should be in Title Case): short, and not a
 * sentence. Labels ending in a full stop, colon or semicolon, or with more than nine words, are
 * prose and stay in sentence case.
 */
export function isTitleLike(text: string): boolean {
  const trimmed = String(text).replace(/\s+/g, ' ').trim();
  if (trimmed.length < 2 || !/[A-Za-z]/.test(trimmed)) return false;
  if (/[.:;]$/.test(trimmed) && !/\.\.\.$|…$/.test(trimmed)) return false;
  if (/[.!?]\s+\S/.test(trimmed)) return false;
  return trimmed.split(' ').length <= 9;
}

function auditWords(text: string): string[] {
  return (
    String(text)
      // A template's token ("{{title}}") and a measure's unit ("52 rem") are data, not words.
      .replace(/\{\{[^}]*\}\}/g, ' ')
      .replace(/\d(?:[\d.,]*)\s*(?:px|rem|em|pt|dp|ms|kb|mb|gb)\b/gi, ' ')
      .replace(/[“”"()[\]{}]/g, ' ')
      .split(/\s+/)
      .map((w) => w.replace(/^[‘'¿¡]+|[’'?!,…]+$|\.{3}$/g, ''))
      .filter(Boolean)
  );
}

function isAuditCodeWord(word: string): boolean {
  return (
    /\d/.test(word) || /[#@/\\~_=<>`$%&*+|]/.test(word) || /\.\w/.test(word) || keepsSpelling(word)
  );
}

/**
 * Audits a rendered DOM label against Penmoss's Title Case rule (used by `scripts/ui-audit.cjs`):
 * skips non-title prose, template tokens and measurements, reports lowercase words that should be
 * capitalised (and "Id" for "ID"), and returns a suggested fix.
 */
export function auditTitleCase(text: string): TitleCaseAuditFinding | null {
  if (!isTitleLike(text)) return null;
  const all = auditWords(text);
  if (all.length === 0) return null;
  const wrong: string[] = [];
  const fixed = String(text).replace(/\s+/g, ' ').trim();
  let suggestion = fixed;
  all.forEach((word, i) => {
    if (isAuditCodeWord(word)) return;
    const parts = word.split('-');
    parts.forEach((part, j) => {
      if (!part || !/^[A-Za-z]/.test(part)) return;
      const edge = (i === 0 && j === 0) || (i === all.length - 1 && j === parts.length - 1);
      if (part === 'Id' || part === 'id') {
        wrong.push(part);
        suggestion = suggestion.replace(new RegExp(`\\b${part}\\b`), 'ID');
        return;
      }
      const lower = part[0] === part[0]!.toLowerCase();
      if (!lower) return;
      if (!edge && SHORT_WORDS.has(part.toLowerCase())) return;
      wrong.push(part);
      suggestion = suggestion.replace(
        new RegExp(`(^|[^A-Za-z])${part}(?![A-Za-z])`),
        (_m, pre: string) => `${pre}${part[0]!.toUpperCase()}${part.slice(1)}`,
      );
    });
  });
  if (wrong.length === 0) return null;
  return { text: fixed, words: wrong, suggestion };
}
