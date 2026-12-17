/**
 * Icons on notes, folders and tags (PEN-371): each is the notebook's own setting (A827), so
 * every device and agent of the notebook shows the same icon. `icon.note.<id>`,
 * `icon.folder.<id>` and `icon.tag.<name>` hold `lucide:<name>` (one of Lucide's icons, A1568)
 * or a character. A client draws them only while a plugin that adds icons (the Icons plugin) is
 * on there; one without that plugin, or from before it, leaves the keys alone.
 */

/** What can have an icon. */
export const ICON_TARGETS = ['note', 'folder', 'tag'] as const;
export type IconTarget = (typeof ICON_TARGETS)[number];

/** Every icon's setting starts with this. */
export const ICON_SETTING_PREFIX = 'icon.';

/** The setting that holds a note's, folder's or tag's icon. */
export const iconSetting = (target: IconTarget, id: string): string =>
  `${ICON_SETTING_PREFIX}${target}.${id}`;

/** The longest value an icon setting holds. */
const ICON_VALUE_MAX_CHARS = 64;

const LUCIDE = /^lucide:[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Why `value` can't be an icon, in words, or null when it can (null itself removes one). */
export function iconValueProblem(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length === 0 || value.length > ICON_VALUE_MAX_CHARS)
    return 'an icon is lucide:<name> or a character';
  if (value.startsWith('lucide:')) return LUCIDE.test(value) ? null : 'not one of Lucide’s icons';
  // A character: one or a few code points (an emoji with its joiners), no spaces or controls.
  if ([...value].length > 12 || /[\s\p{Cc}]/u.test(value))
    return 'an icon is lucide:<name> or a character';
  return null;
}

/** The icon set on a note, folder or tag, or null for none (or one this can't read). */
export function iconOf(
  settings: Readonly<Record<string, unknown>>,
  target: IconTarget,
  id: string,
): string | null {
  const value = settings[iconSetting(target, id)];
  return typeof value === 'string' && iconValueProblem(value) === null ? value : null;
}
