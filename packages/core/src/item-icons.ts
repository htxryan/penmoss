/**
 * Icons on notes, folders and tags (PEN-371): each is the notebook's own setting (A827), so
 * every device and agent of the notebook shows the same icon. `icon.note.<id>`,
 * `icon.folder.<id>` and `icon.tag.<name>` hold `lucide:<name>` (one of Lucide's icons, A1568)
 * or a character, and then, after a space, its colour when it has one (Ryan's answer, 18 Dec
 * 2026): one of the badge's preset names (`moss`) or `#rrggbb`, as `lucide:star red`. A client
 * draws them only while a plugin that adds icons (the Icons plugin) is on there; one without that
 * plugin, or from before it, leaves the keys alone.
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

/** The colours an icon may have by name: the notebook badge's presets (`@penmoss/ui/theme`). */
export const ICON_COLOUR_PRESETS = [
  'moss',
  'teal',
  'blue',
  'indigo',
  'violet',
  'rose',
  'red',
  'orange',
  'ochre',
  'slate',
] as const;

const HEX = /^#[0-9a-f]{6}$/;

/** An icon's value in its parts: the icon (`lucide:<name>` or a character) and its colour. */
export interface IconParts {
  readonly icon: string;
  /** A preset's name, `#rrggbb`, or null for the text's own colour. */
  readonly colour: string | null;
}

/** Splits a stored value at its one space: the icon, then its colour. */
export function iconParts(value: string): IconParts {
  const space = value.indexOf(' ');
  return space < 0
    ? { icon: value, colour: null }
    : { icon: value.slice(0, space), colour: value.slice(space + 1) };
}

/** The stored value of an icon and its colour (null: none). */
export function iconValue(icon: string, colour: string | null): string {
  return colour ? `${icon} ${colour.toLowerCase()}` : icon;
}

/** Whether `colour` is one an icon may have: a preset's name or `#rrggbb` (lower case). */
function isIconColour(colour: string): boolean {
  return (ICON_COLOUR_PRESETS as readonly string[]).includes(colour) || HEX.test(colour);
}

/** Why `value` can't be an icon, in words, or null when it can (null itself removes one). */
export function iconValueProblem(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length === 0 || value.length > ICON_VALUE_MAX_CHARS)
    return 'an icon is lucide:<name> or a character';
  const { icon, colour } = iconParts(value);
  if (colour !== null && !isIconColour(colour))
    return 'its colour is one of the badge presets or #rrggbb';
  if (icon.startsWith('lucide:')) return LUCIDE.test(icon) ? null : 'not one of Lucide’s icons';
  // A character: one or a few code points (an emoji with its joiners), no spaces or controls.
  if (icon.length === 0 || [...icon].length > 12 || /[\s\p{Cc}]/u.test(icon))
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
