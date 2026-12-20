/**
 * Search's operators, aliases and Quick Access's bookmarks for Android (PEN-378, PEN-365,
 * PEN-370), generated as Kotlin: `SearchNavCore.kt` holds the shape of a query with an operator
 * (Search sends such a query to the engine page, which reads it with `parseSearch`), the aliases
 * property and its cap, and the bookmarks' limits, so the phone's rules are the Mac's.
 *
 * After changing them, write it again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/search-nav-kotlin.test.ts`.
 */
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALIASES_PROPERTY, MAX_ALIASES } from '../src/aliases';
import { generated, kotlinFile, kotlinString } from '../src/node/kotlin-source';
import { BOOKMARKS_SETTING, MAX_BOOKMARK_NAME, MAX_BOOKMARKS } from '../src/settings/quick-access';
import { GRAPH_SLIDERS } from '../src/ui-data/graph-tuning';
import { GRAPH_VIEW_MAX_CHARS, GRAPH_VIEW_SETTING } from '../src/settings/settings';
import { looksLikeOperators, OPERATOR_SHAPE } from '../src/search/operators';

const FILE = resolve(
  import.meta.dirname,
  '../../../apps/android/engine-bridge/src/main/kotlin/app/penmoss/engine/search/SearchNavCore.kt',
);
const INDENT = '    ';
/** A number as a Kotlin Double literal. */
const kotlinDouble = (value: number): string =>
  Number.isInteger(value) ? `${value}.0` : String(value);

function kotlin(): string {
  return kotlinFile({
    pkg: 'app.penmoss.engine.search',
    writer: { package: '@penmoss/core', test: 'test/search-nav-kotlin.test.ts' },
    about: [
      'Search’s operators, aliases, Quick Access’s bookmarks and the graph’s view, from core',
      '(`packages/core/src/search/operators.ts`, `aliases.ts`, `quick-access.ts`, `settings.ts`; PEN-378, PEN-365, PEN-370, PEN-379).',
    ],
    declarations: [
      [
        'object SearchNavCore {',
        `${INDENT}/** A query holding an operator: one the engine page's search reads (case ignored). */`,
        `${INDENT}const val OPERATOR_SHAPE: String = ${kotlinString(OPERATOR_SHAPE)}`,
        '',
        `${INDENT}/** The property that holds a note's other names. */`,
        `${INDENT}const val ALIASES_PROPERTY: String = ${kotlinString(ALIASES_PROPERTY)}`,
        '',
        `${INDENT}/** The most aliases read from one note. */`,
        `${INDENT}const val MAX_ALIASES: Int = ${MAX_ALIASES}`,
        '',
        `${INDENT}/** Quick Access's bookmarks, a synced setting of the device map. */`,
        `${INDENT}const val BOOKMARKS_SETTING: String = ${kotlinString(BOOKMARKS_SETTING)}`,
        '',
        `${INDENT}/** At most this many bookmarks, groups and the bookmarks in them all counted. */`,
        `${INDENT}const val MAX_BOOKMARKS: Int = ${MAX_BOOKMARKS}`,
        '',
        `${INDENT}/** How long a group's or a saved search's name may be. */`,
        `${INDENT}const val MAX_BOOKMARK_NAME: Int = ${MAX_BOOKMARK_NAME}`,
        '',
        `${INDENT}/** The graph's Filter and colour groups, the notebook's own setting (JSON text; PEN-379). */`,
        `${INDENT}const val GRAPH_VIEW_SETTING: String = ${kotlinString(GRAPH_VIEW_SETTING)}`,
        '',
        `${INDENT}/** The longest graph view a notebook keeps, in characters. */`,
        `${INDENT}const val GRAPH_VIEW_MAX_CHARS: Int = ${GRAPH_VIEW_MAX_CHARS}`,
        '',
        `${INDENT}/** The graph's Display and Forces sliders, in order (core's \`graph-tuning.ts\`); each defaults to 1. */`,
        `${INDENT}val GRAPH_SLIDERS: List<GraphSliderSpec> = listOf(`,
        ...GRAPH_SLIDERS.map(
          (slider) =>
            `${INDENT}${INDENT}GraphSliderSpec(${kotlinString(slider.key)}, ${kotlinString(slider.label)}, ${kotlinString(slider.event)}, ${kotlinString(slider.section)}, ${kotlinDouble(slider.min)}, ${kotlinDouble(slider.max)}, ${kotlinDouble(slider.step)}),`,
        ),
        `${INDENT})`,
        '}',
      ].join('\n'),
      [
        "/** One of the graph's sliders: its key in `graph.view`'s `tuning`, words, analytics id, section and range. */",
        'data class GraphSliderSpec(',
        `${INDENT}val key: String,`,
        `${INDENT}val label: String,`,
        `${INDENT}val event: String,`,
        `${INDENT}val section: String,`,
        `${INDENT}val min: Double,`,
        `${INDENT}val max: Double,`,
        `${INDENT}val step: Double,`,
        ')',
      ].join('\n'),
    ],
  });
}

describe('SearchNavCore.kt (PEN-378, PEN-365, PEN-370)', () => {
  it('is core’s operator shape, aliases and bookmark limits', () => {
    const text = kotlin();
    expect(generated(FILE, text)).toBe(text);
  });

  it('tells a query with an operator from one of words', () => {
    for (const query of ['path:Work', 'x -tag:a', '[status]', '/\\d+/', 'task-todo:']) {
      expect(looksLikeOperators(query), query).toBe(true);
    }
    for (const query of ['garden plan', 'title:garden', '"a: b"', 'a/b c', 'C++']) {
      expect(looksLikeOperators(query), query).toBe(false);
    }
  });
});
