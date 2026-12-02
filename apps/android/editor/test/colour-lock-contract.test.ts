/// <reference types="node" />
/**
 * Glyphs that come in their own colours (A1588): apps/android/contract/colour-lock-v1.json is
 * `@penmoss/core`'s `isColourLocked`: what it says of every Character and of glyphs typed in
 * (sequences, selectors, letters), so the Kotlin `ColourLock` is held to the web's rule rather
 * than to tests copied from it. The `Emoji_Presentation` ranges its regular expression matches,
 * and the note Settings shows, are generated as Kotlin (`ColourLockCore.kt`, A1736).
 *
 * After changing `packages/core/src/colour-lock.ts`, the Characters or Node's Unicode, write the
 * files again: `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/android-editor test colour-lock-contract`.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadCharacters } from '@penmoss/core/characters';
import { COLOUR_LOCKED_NOTE, isColourLocked, isEmojiPresentation } from '@penmoss/core/colour-lock';
import { generated, kotlinFile, kotlinString } from '@penmoss/core/node/kotlin-source';
import { describe, expect, it } from 'vitest';
import contract from '../../contract/colour-lock-v1.json';

/** Typed glyphs beyond the Characters: selectors, sequences, letters, a Lucide name. */
const TYPED = [
  '',
  'A',
  'ß',
  '7',
  '#',
  '★',
  '❤',
  '\u2764\uFE0F',
  '\u231A',
  '\u231A\uFE0E',
  '\uFE0F',
  '#\uFE0F\u20E3',
  '🇬🇧',
  '👍🏽',
  '👨‍👩‍👧‍👦',
  '🏳️‍🌈',
  '\u2605\uFE0F',
  'lucide:star',
];

/** The code points `isEmojiPresentation` matches, as inclusive ranges. */
function presentationRanges(): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let start = -1;
  for (let point = 0; point <= 0x110000; point++) {
    const yes = point < 0x110000 && isEmojiPresentation(String.fromCodePoint(point));
    if (yes && start < 0) start = point;
    if (!yes && start >= 0) {
      ranges.push([start, point - 1]);
      start = -1;
    }
  }
  return ranges;
}

const KOTLIN = resolve(
  import.meta.dirname,
  '../../engine-bridge/src/main/kotlin/app/penmoss/engine/settings/ColourLockCore.kt',
);
const INDENT = '    ';
const PER_LINE = 8;

function kotlin(): string {
  const points = presentationRanges()
    .flat()
    .map((point) => `0x${point.toString(16).toUpperCase()}`);
  const lines: string[] = [];
  for (let at = 0; at < points.length; at += PER_LINE)
    lines.push(`${INDENT}${INDENT}${points.slice(at, at + PER_LINE).join(', ')},`);
  return kotlinFile({
    pkg: 'app.penmoss.engine.settings',
    writer: { package: '@penmoss/android-editor', test: 'test/colour-lock-contract.test.ts' },
    about: [
      'Colour-locked glyphs’ data (A1588), as core’s `packages/core/src/colour-lock.ts` and the',
      'JavaScript engine’s Unicode give it.',
    ],
    declarations: [
      [
        'internal object ColourLockCore {',
        `${INDENT}/** \`Emoji_Presentation\`, as inclusive ranges in order: first, last, first, last, … */`,
        `${INDENT}val EMOJI_PRESENTATION: IntArray = intArrayOf(`,
        ...lines,
        `${INDENT})`,
        '',
        `${INDENT}/** What Settings says in place of the colour, for a glyph that is colour-locked. */`,
        `${INDENT}const val NOTE = ${kotlinString(COLOUR_LOCKED_NOTE)}`,
        '}',
      ].join('\n'),
    ],
  });
}

describe('ColourLockCore.kt', () => {
  it('is core’s emoji ranges and note', () => {
    const text = kotlin();
    expect(generated(KOTLIN, text)).toBe(text);
  });
});

describe('colour lock contract v1', () => {
  it('is core’s isColourLocked: every Character and typed glyphs', async () => {
    const characters = await loadCharacters();
    const glyphs = [...characters.map((each) => each.glyph), ...TYPED];
    const expected = {
      version: 1,
      locked: glyphs.filter(isColourLocked),
      unlocked: glyphs.filter((glyph) => !isColourLocked(glyph)),
    };
    if (process.env['PENMOSS_WRITE_CONTRACTS']) {
      // Run from the package, as `pnpm --filter` does.
      const file = resolve(process.cwd(), '../contract/colour-lock-v1.json');
      writeFileSync(file, `${JSON.stringify(expected, null, 2)}\n`);
    }
    expect(contract).toEqual(expected);
  });
});
