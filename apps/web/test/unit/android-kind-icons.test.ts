/**
 * Shared app, editor, base, settings, and plugin kind icons on Android (PEN-296, T8 of PEN-401):
 * `KindIconsCore.kt` is generated straight from `@penmoss/core/icon-paths` (`UI_ICON_SHAPES`), so
 * the phone draws the exact same 24 × 24 paths as the web and nothing is copied by hand.
 *
 * After changing an icon or `KIND_ICONS`, write the file again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/web exec vitest run test/unit/android-kind-icons.test.ts`.
 */
import { fileURLToPath } from 'node:url';
import { UI_ICON_SHAPES, type IconName, type IconShape } from '@penmoss/core/icon-paths';
import { generated, kotlinFile, kotlinString } from '@penmoss/core/node/kotlin-source';
import { KIND_ICONS, SHIPPED, TURN_ON_ROW_ICONS } from '@penmoss/plugins';
import { describe, expect, it } from 'vitest';

const KOTLIN = fileURLToPath(
  new URL(
    '../../../android/app/src/main/java/app/penmoss/ui/common/KindIconsCore.kt',
    import.meta.url,
  ),
);

/** App icons drawn on Android (`BaseIcons.kt`, `EditorIcons.kt`, `SettingsIcons.kt`, `BaseIcon`). */
const ANDROID_APP_ICONS: readonly IconName[] = [
  'base',
  'board',
  'cards',
  'filter',
  'eyeOff',
  'sort',
  'group',
  'sliders',
  'more',
  'list',
  'bold',
  'italic',
  'code',
  'link',
  'heading',
  'footnote',
  'numberedList',
  'checklist',
  'indent',
  'outdent',
  'picture',
  'undo',
  'redo',
  'plus',
  'star',
  'check',
  'grip',
  'nextCell',
  'previousCell',
  'addRow',
  'addColumn',
  'attach',
  'palette',
  'journal',
  'inbox',
  'refresh',
  'panelL',
  'file',
  'sun',
  'moon',
  'monitor',
  'folder',
  'folderPlus',
  'notebook',
  'globe',
  'sparkle',
  'terminal',
  'key',
  'info',
  'laptop',
  'keyboard',
  'widthFull',
  'search',
  'today',
  'week',
  'graph',
  'command',
  'gear',
  'comment',
  'history',
  'trash',
  'pin',
  'shield',
  'copy',
];

const round = (d: string) =>
  d.replace(/-?\d+\.\d{4,}/g, (n) => String(Math.round(Number(n) * 1000) / 1000));

function formatShape(shape: IconShape): string {
  const filled = Boolean(shape.filled);
  const stroke = shape.strokeWidth !== undefined ? `, strokeWidth = ${shape.strokeWidth}f` : '';
  return `KindShape(${kotlinString(round(shape.d))}, filled = ${filled}${stroke})`;
}

function kotlin(): string {
  // Plugin kind icons (`KIND_ICONS`), Settings → Plugins (`plugin`), Turn On… rows (PEN-331),
  // and all shared web/Android UI icons (`ANDROID_APP_ICONS`).
  const names = [
    ...new Set<IconName>([...KIND_ICONS, 'plugin', ...TURN_ON_ROW_ICONS, ...ANDROID_APP_ICONS]),
  ];
  const entries = names.map((name) => {
    const parts = UI_ICON_SHAPES[name].map(formatShape);
    return `    ${kotlinString(name)} to listOf(\n${parts.map((p) => `        ${p},`).join('\n')}\n    ),`;
  });
  return kotlinFile({
    pkg: 'app.penmoss.ui.common',
    writer: { package: '@penmoss/web', test: 'test/unit/android-kind-icons.test.ts' },
    about: [
      'The shared icons the phone draws (`KIND_ICONS` and the app’s line icons, PEN-296 / PEN-401),',
      'from `@penmoss/core/icon-paths`: 24 × 24, a 1.5 stroke (unless overridden), round caps and',
      'joins; a filled shape is a dot.',
    ],
    declarations: [
      [
        '/** One shape of an icon: its path data, whether it is filled, and its stroke width. */',
        'internal data class KindShape(val path: String, val filled: Boolean, val strokeWidth: Float = 1.5f)',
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
        '/** Each shared icon’s shapes, by its name in `@penmoss/core/icon-paths`. */',
        'internal val KIND_ICON_SHAPES: Map<String, List<KindShape>> = linkedMapOf(',
        ...entries,
        ')',
      ].join('\n'),
    ],
  });
}

describe('KindIconsCore.kt', () => {
  it('is each shared icon as @penmoss/core/icon-paths defines it', () => {
    const text = kotlin();
    expect(text).toContain('"page" to listOf(');
    expect(generated(KOTLIN, text)).toBe(text);
  });
});
