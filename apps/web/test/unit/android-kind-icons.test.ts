/**
 * Plugin kinds' icons on Android (PEN-296): `KindIconsCore.kt` is each of `KIND_ICONS` drawn by
 * the web's Icon (`packages/ui/src/icons/Icon.tsx`) as path data, its circles and rectangles made
 * paths, so the phone shows a kind with the Mac's icon and nothing is copied by hand.
 *
 * After changing an icon or `KIND_ICONS`, write the file again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/web exec vitest run test/unit/android-kind-icons.test.ts`.
 */
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { generated, kotlinFile, kotlinString } from '@penmoss/core/node/kotlin-source';
import { KIND_ICONS, SHIPPED, TURN_ON_ROW_ICONS } from '@penmoss/plugins';
import { Icon } from '@penmoss/ui/icons';
import { describe, expect, it } from 'vitest';

const KOTLIN = fileURLToPath(
  new URL(
    '../../../android/app/src/main/java/app/penmoss/ui/common/KindIconsCore.kt',
    import.meta.url,
  ),
);

const attr = (tag: string, name: string): string | null =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const num = (tag: string, name: string): number => Number(attr(tag, name) ?? 0);

/** One drawn shape as path data, and whether it is filled (a dot) rather than stroked. */
function shapes(markup: string): { d: string; filled: boolean }[] {
  const out: { d: string; filled: boolean }[] = [];
  for (const [tag] of markup.matchAll(/<(path|rect|circle)\b[^>]*>/g)) {
    const filled = attr(tag, 'fill') === 'currentColor';
    if (tag.startsWith('<path')) {
      out.push({ d: attr(tag, 'd')!, filled });
    } else if (tag.startsWith('<circle')) {
      const [cx, cy, r] = [num(tag, 'cx'), num(tag, 'cy'), num(tag, 'r')];
      out.push({
        d: `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`,
        filled,
      });
    } else {
      const [x, y, w, h, rx] = [
        num(tag, 'x'),
        num(tag, 'y'),
        num(tag, 'width'),
        num(tag, 'height'),
        num(tag, 'rx'),
      ];
      const r = Math.min(rx, w / 2, h / 2);
      out.push({
        d:
          r > 0
            ? `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`
            : `M${x} ${y}h${w}v${h}h${-w}z`,
        filled,
      });
    }
  }
  return out;
}

const round = (d: string) =>
  d.replace(/-?\d+\.\d{4,}/g, (n) => String(Math.round(Number(n) * 1000) / 1000));

function kotlin(): string {
  // Settings → Plugins' own icon too (`plugin`), which the phone's Settings draws, and Turn On…'s
  // rows' icons (PEN-331).
  const names = [...new Set([...KIND_ICONS, 'plugin' as const, ...TURN_ON_ROW_ICONS])];
  const entries = names.map((name) => {
    const drawn = shapes(renderToStaticMarkup(createElement(Icon, { name })));
    const parts = drawn.map(
      (shape) => `KindShape(${kotlinString(round(shape.d))}, filled = ${shape.filled})`,
    );
    return `    ${kotlinString(name)} to listOf(\n${parts.map((p) => `        ${p},`).join('\n')}\n    ),`;
  });
  return kotlinFile({
    pkg: 'app.penmoss.ui.common',
    writer: { package: '@penmoss/web', test: 'test/unit/android-kind-icons.test.ts' },
    about: [
      'The icons a plugin’s kind may show (`KIND_ICONS`, PEN-296), drawn as the web’s Icon draws',
      'them: 24 × 24, a 1.5 stroke, round caps and joins; a filled shape is a dot.',
    ],
    declarations: [
      [
        '/** One shape of a kind’s icon: its path data, and whether it is filled rather than stroked. */',
        'internal data class KindShape(val path: String, val filled: Boolean)',
      ].join('\n'),
      [
        '/** A kind of a plugin shipped with the app, as lists and screens name it. */',
        'internal data class ShippedKind(',
        '    val name: String,',
        '    val icon: String,',
        '    val pluginId: String,',
        '    val pluginName: String,',
        '    val extension: String,',
        '    val newTitle: String?,',
        ')',
      ].join('\n'),
      [
        '/** The shipped plugins’ kinds (Pages’ page), by kind: known before any notebook is read. */',
        'internal val SHIPPED_KINDS: Map<String, ShippedKind> = linkedMapOf(',
        ...SHIPPED.flatMap((plugin) =>
          plugin.kinds.map(
            (kind) =>
              `    ${kotlinString(`${plugin.id}/${kind.id}`)} to ShippedKind(${[
                kind.name,
                kind.icon,
                plugin.id,
                plugin.name,
                kind.extension,
              ]
                .map(kotlinString)
                .join(', ')}, ${kind.new ? kotlinString(kind.new.title) : 'null'}),`,
          ),
        ),
        ')',
      ].join('\n'),
      [
        '/** Each kind icon’s shapes, by its name. */',
        'internal val KIND_ICON_SHAPES: Map<String, List<KindShape>> = linkedMapOf(',
        ...entries,
        ')',
      ].join('\n'),
    ],
  });
}

describe('KindIconsCore.kt', () => {
  it('is each kind icon as the web draws it', () => {
    const text = kotlin();
    expect(text).toContain('"page" to listOf(');
    expect(generated(KOTLIN, text)).toBe(text);
  });
});
