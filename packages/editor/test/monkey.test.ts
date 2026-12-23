/**
 * The editor under random use: keys, typing, commands and selections in a note with every block.
 * After each step the note must be valid, its Markdown must say the same thing when read back (the
 * note is that file), and undoing everything must give the first note again. A failure names its
 * seed and steps; PENMOSS_MONKEY_RUNS and PENMOSS_MONKEY_SEED run more, or one again.
 */
import { schema } from '@penmoss/core/schema';
import { TextSelection, NodeSelection, AllSelection } from '@tiptap/pm/state';
import type { JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { afterAll, describe, it } from 'vitest';
import { parseMarkdown } from '../../core/src/markdown/parse';
import { serializeMarkdown } from '../../core/src/markdown/serialize';
import { contentOf } from '../../core/test/support/doc-arbitraries';
import type { CollabEditor } from '../src/collab';
import { EDITOR_COMMANDS } from '../src/commands';
import { openEditor, press, type } from './support/editor';

const RUNS = Number(globalThis.process?.env['PENMOSS_MONKEY_RUNS'] ?? 12);
const ONLY = globalThis.process?.env['PENMOSS_MONKEY_SEED'];
const FIRST = Number(globalThis.process?.env['PENMOSS_MONKEY_FIRST'] ?? 1);
const REPORT = globalThis.process?.env['PENMOSS_MONKEY_REPORT'];
const STEPS = 30;

const NOTE = `# Heading One

A paragraph with **bold**, *italic*, ~~struck~~, \`code\`, ==high==, a [link](https://example.com), [[Dune]] and #tag.

> A quote.
>
> Its second paragraph.

> [!note] A Note
> Said in a callout.

- One
  - One and a half
    - Deeper
- Two

1. First
2. Second
   1. Inner

- [ ] To do
- [x] Done
  - [ ] Under it

\`\`\`ts
export const answer = 42;
// second line
\`\`\`

| Left | Centre | Right |
| :--- | :---: | ---: |
| a | b | 1 |
| c | d | 2 |

---

Inline $e^x$ and a block:

$$
x^2
$$

![[Dune]]

A footnote.[^a]

[^a]: Its words.
`;

/** A small seeded generator (mulberry32), so a failure can be run again. */
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    below: (n: number) => Math.floor(next() * n),
    one: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!,
    chance: (p: number) => next() < p,
  };
}

const TEXTS = [
  'word ',
  '# ',
  '- ',
  '1. ',
  '[] ',
  '> ',
  '**b** ',
  '*i* ',
  '`c` ',
  '==h== ',
  '~~s~~ ',
  '---\n',
  '```\n',
  '```js\n',
  '$x$ ',
  '| a | b |\n',
  '#tag ',
  '\\',
  '*',
  '_a_b ',
  '  ',
  '<b>',
  '&amp;',
  '1) ',
  '+ ',
  '%%x%% ',
  '^[f] ',
  '> [!tip] t\n',
  'é🌱',
];
const KEYS = [
  'Enter',
  'Enter',
  'Backspace',
  'Backspace',
  'Delete',
  'Tab',
  'Shift+Tab',
  'Shift+Enter',
  'Mod+Enter',
  'ArrowUp',
  'ArrowDown',
  'Mod+Backspace',
];
/** These open a menu, a field or a picker, or ask the app for something. */
const OPENS =
  /undo|redo|insertBlock|symbolPicker|link$|toolbar|comment|image|file|wikilink|embed|base|symbol$/;
const COMMANDS = EDITOR_COMMANDS.filter((command) => !OPENS.test(command.id));

/**
 * What a note says, without its spaces (markdown keeps none at a line's ends, and a line break in
 * a heading is a space) and without the formulas and hidden comments still to be written.
 */
const words = (doc: PMNode) =>
  contentOf(doc)
    .map((piece) => piece.replace(/\s+/g, ''))
    .filter((piece) => piece && piece !== 'math:' && piece !== '^[]')
    .join('')
    .replaceAll('%%%%', '');

/** Where two notes' words part. */
function apart(was: string, now: string): string {
  let at = 0;
  while (at < was.length && was[at] === now[at]) at += 1;
  const near = (text: string) => JSON.stringify(text.slice(Math.max(0, at - 20), at + 60));
  return `had ${near(was)}\nnow ${near(now)}`;
}

/** The same note opened again, so its first content is not an edit to undo. */
function reopened(first: CollabEditor): CollabEditor {
  first.destroy();
  return openEditor(undefined, undefined, first.replica);
}

describe('the editor under random use', () => {
  const seeds = ONLY
    ? ONLY.split(',').map(Number)
    : Array.from({ length: RUNS }, (_, index) => FIRST + index);
  const seen = new Map<string, string>();
  afterAll(() => {
    if (REPORT) console.log(`${seen.size} kinds`);
  });
  it.each(seeds)(
    'keeps a valid note that its Markdown and undo both give back (seed %i)',
    (seed) => {
      const { below, one, chance } = random(seed);
      const start = parseMarkdown(NOTE).doc;
      const collab = reopened(openEditor((start.toJSON() as JSONContent).content));
      const { editor } = collab;
      const { view } = editor;
      const steps: string[] = [];
      const first = JSON.stringify(view.state.doc.toJSON());
      const problem = (what: string, detail = '') => {
        const last = steps.at(-1) ?? '';
        const text = `seed ${seed}, step ${steps.length} (${steps.slice(-4).join(' · ')}): ${what}\n${detail}`;
        if (!REPORT) throw new Error(text);
        const key = `${what.slice(0, 60)} | ${last.replace(/\d+/g, 'n')}`;
        if (!seen.has(key)) console.log(text);
        seen.set(key, text);
      };
      const position = () => {
        const spots: number[] = [];
        view.state.doc.descendants((node, pos) => {
          if (node.isTextblock) {
            spots.push(pos + 1, pos + 1 + node.content.size);
            spots.push(pos + 1 + below(node.content.size + 1));
          }
          return true;
        });
        return one(spots);
      };
      const act = () => {
        const { doc, tr } = view.state;
        const roll = below(100);
        if (roll < 25) {
          const at = position();
          steps.push(`caret ${at}`);
          view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(at))));
        } else if (roll < 37) {
          const [a, b] = [position(), position()];
          steps.push(`select ${a}–${b}`);
          view.dispatch(tr.setSelection(TextSelection.between(doc.resolve(a), doc.resolve(b))));
        } else if (roll < 39) {
          const at = below(doc.childCount);
          let pos = 0;
          for (let i = 0; i < at; i += 1) pos += doc.child(i).nodeSize;
          if (!NodeSelection.isSelectable(doc.child(at))) return;
          steps.push(`node ${pos}`);
          view.dispatch(tr.setSelection(NodeSelection.create(doc, pos)));
        } else if (roll < 40) {
          steps.push('all');
          view.dispatch(tr.setSelection(new AllSelection(doc)));
        } else if (roll < 62) {
          const text = one(TEXTS);
          steps.push(`type ${JSON.stringify(text)}`);
          type(view, text);
        } else if (roll < 84) {
          const key = one(KEYS);
          steps.push(key);
          const parts = key.split('+');
          const name = parts.pop()!;
          const handled = press(view, name, {
            shiftKey: parts.includes('Shift'),
            ctrlKey: parts.includes('Mod'),
          });
          // What the browser does with a key nothing took.
          if (!handled && (name === 'Backspace' || name === 'Delete')) {
            const { empty, from, to, $from } = view.state.selection;
            // A browser takes both halves of an emoji.
            const size = (at: number) =>
              at >= 0 && /[\ud800-\udbff]/.test(view.state.doc.textBetween(at, at + 1)) ? 2 : 1;
            if (!empty) view.dispatch(view.state.tr.deleteSelection());
            else if (name === 'Backspace' && $from.parentOffset > 0)
              view.dispatch(view.state.tr.delete(from - size(from - 2), from));
            else if (name === 'Delete' && $from.parentOffset < $from.parent.content.size)
              view.dispatch(view.state.tr.delete(to, to + size(to)));
          }
        } else {
          const command = one(COMMANDS);
          steps.push(command.id);
          command.run({ editor, source: 'palette' });
        }
      };
      const check = () => {
        const { doc } = view.state;
        doc.check();
        // By the schema notes are saved with, not the editor's own copy of it.
        const saved = schema.nodeFromJSON(doc.toJSON());
        const markdown = serializeMarkdown({ frontmatter: null, doc: saved });
        const read = parseMarkdown(markdown).doc;
        const [was, now] = [words(saved), words(read)];
        if (was !== now) problem('the Markdown lost something', apart(was, now));
        const again = serializeMarkdown({ frontmatter: null, doc: read });
        if (again !== markdown) {
          const [a, b] = [markdown.split('\n'), again.split('\n')];
          const at = a.findIndex((line, index) => line !== b[index]);
          problem(
            'the Markdown changed on a second save',
            `first\n${a.slice(Math.max(0, at - 1), at + 4).join('\n')}\nsecond\n${b.slice(Math.max(0, at - 1), at + 4).join('\n')}`,
          );
        }
      };
      const count = STEPS + (chance(0.1) ? STEPS * 3 : 0);
      for (let step = 0; step < count; step += 1) {
        try {
          act();
          check();
        } catch (error) {
          if (!REPORT) throw error;
          problem(`threw ${(error as Error).message}`, (error as Error).stack?.slice(0, 700));
          break;
        }
      }
      // Everything undone is the note as it was (the caret aside).
      for (let i = 0; i < 400 && collab.undo(); i += 1);
      if (JSON.stringify(view.state.doc.toJSON()) !== first) {
        const text = (json: string) => words(schema.nodeFromJSON(JSON.parse(json)));
        const [was, now] = [text(first), text(JSON.stringify(view.state.doc.toJSON()))];
        problem('undoing everything gave another note', `${steps.join(' · ')}\n${apart(was, now)}`);
      }
      collab.destroy();
    },
    60_000,
  );
});
