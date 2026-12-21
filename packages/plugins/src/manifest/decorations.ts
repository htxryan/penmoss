import type { Checker } from './checker';
import { DECORATION_TARGETS, type DecorationsManifest, type DecorationTarget } from './types';

export function parseDecorations(
  check: Checker,
  root: Record<string, unknown>,
): DecorationsManifest | undefined {
  if (root['decorations'] === undefined) return undefined;
  const record = check.object(root['decorations'], 'decorations');
  const icons = record ? check.object(record['icons'], 'decorations.icons') : null;
  const on = icons ? icons['on'] : undefined;
  if (
    icons &&
    (!Array.isArray(on) ||
      on.length === 0 ||
      on.some((t) => !(DECORATION_TARGETS as readonly unknown[]).includes(t)))
  ) {
    check.fail('decorations.icons.on', `must list some of ${DECORATION_TARGETS.join(', ')}`);
    return undefined;
  }
  return icons ? { icons: { on: [...new Set(on as DecorationTarget[])] } } : undefined;
}
