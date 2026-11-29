#!/usr/bin/env node
// The user docs' mechanical rules (docs/user-docs.md, A1725); the rest is a reviewer's job
// (.claude/skills/penmoss-docs-review). Fails on:
//
// - history and migration notes: "before November 2026", "older copies", "predates", "still
//   works", "no longer", "used to", "legacy";
// - reassurance and filler: "nothing is lost", "stays as it is", "is fine", "you can always",
//   "don't worry", "this page shows", "simply", "in order to", "note that", "basically";
// - a paragraph or bullet of more than 4 sentences or 80 words.
//
// Frontmatter, code, inline code, bold names, tables, headings, imports and HTML are skipped.
// Part of `task lint` and `task check:changed`.
//
//   node scripts/docs-style.mjs [file …]   (default: every page in site/src/content/docs/docs)
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DOCS = 'site/src/content/docs/docs';
const MONTH =
  '(January|February|March|April|May|June|July|August|September|October|November|December)';
const NOW = 'history: say what is true now';

/** @type {[RegExp, string][]} */
const BANNED = [
  [new RegExp(`\\b(before|until|since|after) ${MONTH} 20\\d\\d\\b`, 'i'), NOW],
  [/\b(older|earlier) (Penmoss|cop(y|ies)|relays?|commands?|scripts?)\b/i, NOW],
  [/\bpredates?\b/i, NOW],
  [/\bstill works?\b/i, NOW],
  [/\bno longer\b/i, NOW],
  [/\bused to\b/i, NOW],
  [/\blegacy\b/i, NOW],
  [/\bnothing is lost\b/i, 'reassurance: delete it'],
  [/\bstays? as (it is|they are)\b/i, 'reassurance: delete it'],
  [/\bis fine\b/i, 'reassurance: delete it'],
  [/\byou can always\b/i, 'reassurance: delete it'],
  [/\bdon[’']t worry\b/i, 'reassurance: delete it'],
  [/\bthis page (shows|explains|describes|covers)\b/i, 'filler: start with the action'],
  [/\bsimply\b/i, 'filler: delete it'],
  [/\bin order to\b/i, 'filler: say "to"'],
  [/\bnote that\b/i, 'filler: delete it'],
  [/\bbasically\b/i, 'filler: delete it'],
];

const MAX_WORDS = 80;
const MAX_SENTENCES = 4;

/**
 * A page's prose, a line at a time: list markers stripped, inline code and bold names blanked.
 * @param {string} text
 */
function prose(text) {
  const lines = text.split('\n');
  /** @type {{ line: number, text: string }[]} */
  const out = [];
  let fence = false;
  let front = lines[0] === '---';
  for (let i = front ? 1 : 0; i < lines.length; i++) {
    const t = (lines[i] ?? '').trim();
    if (front) {
      if (t === '---') front = false;
      continue;
    }
    if (/^(```|~~~)/.test(t)) {
      fence = !fence;
      continue;
    }
    if (fence || t === '' || /^(\||#|<|:::|import |export |\{|\})/.test(t)) continue;
    const plain = t
      .replace(/^([-*]|\d+\.)\s+/, '')
      .replace(/`[^`]*`/g, '`…`')
      .replace(/\*\*[^*]+\*\*/g, (b) => (/[.!?]$/.test(b) ? '**…**.' : '**…**'));
    out.push({ line: i + 1, text: plain });
  }
  return out;
}

/**
 * What breaks the rules on one page.
 * @param {string} text
 * @param {string} [file]
 * @returns {string[]}
 */
export function problems(text, file = '<page>') {
  /** @type {string[]} */
  const found = [];
  for (const { line, text: t } of prose(text)) {
    for (const [re, why] of BANNED) {
      const m = re.exec(t);
      if (m) found.push(`${file}:${line}: "${m[0]}" is ${why}`);
    }
    const words = t.split(/\s+/).filter(Boolean).length;
    const sentences = (t.match(/[.!?](\s|$)/g) ?? []).length;
    if (words > MAX_WORDS || sentences > MAX_SENTENCES) {
      found.push(
        `${file}:${line}: ${words} words and ${sentences} sentences in one paragraph or bullet (at most ${MAX_WORDS} and ${MAX_SENTENCES}): split it or cut it`,
      );
    }
  }
  return found;
}

/** @param {string} dir @returns {string[]} */
function pages(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pages(path);
    return /\.mdx?$/.test(name) ? [path] : [];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const files = args.length
    ? args.filter((f) => f.startsWith(`${DOCS}/`) && /\.mdx?$/.test(f))
    : pages(DOCS);
  const found = files.flatMap((f) => problems(readFileSync(f, 'utf8'), f));
  for (const p of found) console.error(p);
  if (found.length) {
    console.error('The user docs say only what a person needs: docs/user-docs.md (A1725).');
    process.exit(1);
  }
}
