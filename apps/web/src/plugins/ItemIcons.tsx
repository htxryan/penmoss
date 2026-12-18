/** Icons on notes, folders and tags (PEN-371): where they're drawn, Set Icon… and its picker. */
import {
  ICON_COLOUR_PRESETS,
  iconParts,
  iconValue,
  type IconTarget,
} from '@penmoss/core/item-icons';
import { Icon, type IconName } from '@penmoss/ui/icons';
import { NOTEBOOK_BADGE_COLOURS } from '@penmoss/ui/theme';
import { useState, useSyncExternalStore } from 'react';
import { ColourPicker } from '../shell/ColourPicker';
import { IconPickerDialog } from '../shell/IconPickerDialog';
import { LUCIDE_PREFIX, LucideSvg, lucideName, useLucideIcon } from '../shell/lucide';
import { MenuItem } from '../shell/Menu';
import type { Source } from '../sources/registry';
import { useNoteSource, useSource } from '../sources/hooks';
import {
  askForIcon,
  closeAsked,
  readAsked,
  setItemIcon,
  subscribeAsked,
  useCanSetIcon,
  useItemIcon,
} from './item-icons';

/**
 * A note's, folder's or tag's icon where it is named, or `fallback` (its kind's own icon) when it
 * has none; nothing when it has none and there is no fallback.
 */
export function ItemIcon({
  target,
  id,
  source,
  size,
  className,
  fallback,
}: {
  readonly target: IconTarget;
  readonly id: string;
  readonly source?: Source | null | undefined;
  readonly size: number;
  readonly className?: string | undefined;
  readonly fallback?: IconName | undefined;
}) {
  const value = useItemIcon(target, id, source);
  if (value === null)
    return fallback ? (
      <Icon name={fallback} size={size} {...(className ? { className } : {})} />
    ) : null;
  return <IconValue value={value} size={size} className={className} fallback={fallback} />;
}

/** The colours Set Icon… offers by name: the badge's presets, in their order. */
const COLOUR_LABELS: Readonly<Record<string, string>> = {
  moss: 'Moss',
  teal: 'Teal',
  blue: 'Blue',
  indigo: 'Indigo',
  violet: 'Violet',
  rose: 'Rose',
  red: 'Red',
  orange: 'Orange',
  ochre: 'Ochre',
  slate: 'Slate',
};

/** An icon's colour as CSS: a preset's, or its `#rrggbb`; undefined for the text's own. */
function iconColourCss(colour: string | null): string | undefined {
  if (colour === null) return undefined;
  return NOTEBOOK_BADGE_COLOURS[colour as keyof typeof NOTEBOOK_BADGE_COLOURS] ?? colour;
}

/** An icon's value drawn, in its colour: a Lucide icon as it loads, or the character. */
export function IconValue({
  value,
  size,
  className,
  fallback,
}: {
  readonly value: string;
  readonly size: number;
  readonly className?: string | undefined;
  readonly fallback?: IconName | undefined;
}) {
  const { icon, colour } = iconParts(value);
  const name = lucideName(icon);
  const node = useLucideIcon(name);
  const classes = className ? `item-icon ${className}` : 'item-icon';
  const color = iconColourCss(colour);
  if (name === null)
    return (
      <span
        className={`${classes} item-icon-glyph`}
        style={{ fontSize: size, width: size, height: size, ...(color ? { color } : {}) }}
        aria-hidden="true"
        data-item-icon={value}
      >
        {icon}
      </span>
    );
  if (!node)
    // Loading, or a name this build doesn't know: the kind's icon holds its place.
    return fallback ? (
      <Icon name={fallback} size={size} {...(className ? { className } : {})} />
    ) : (
      <span className={classes} style={{ width: size, height: size }} aria-hidden="true" />
    );
  return (
    <span
      className={classes}
      data-item-icon={value}
      aria-hidden="true"
      style={color ? { color } : undefined}
    >
      <LucideSvg node={node} name={name} size={size} />
    </span>
  );
}

const PICKER_TITLES: Readonly<Record<IconTarget, string>> = {
  note: 'Choose an Icon for the Note',
  folder: 'Choose an Icon for the Folder',
  tag: 'Choose an Icon for the Tag',
};

/** The icon picker Set Icon… opens: mounted once, at the app's root. */
export function ItemIconPicker() {
  const open = useSyncExternalStore(subscribeAsked, readAsked, readAsked);
  if (!open) return null;
  return <ItemIconPickerFor key={`${open.target}.${open.id}`} asked={open} />;
}

/**
 * Set Icon…'s picker for one note, folder or tag: Lucide's icons or a character, and the Colour
 * it is drawn in (Ryan's answer, 18 Dec 2026). A new colour applies at once to the icon it has;
 * a pick takes the colour chosen.
 */
function ItemIconPickerFor({
  asked,
}: {
  readonly asked: NonNullable<ReturnType<typeof readAsked>>;
}) {
  const current = asked.current === null ? null : iconParts(asked.current);
  const [colour, setColour] = useState<string | null>(current?.colour ?? null);
  const close = closeAsked;
  const chooseColour = (value: string) => {
    const next = value === DEFAULT_COLOUR ? null : value;
    setColour(next);
    // An icon it has already takes the colour now.
    if (current) setItemIcon(asked.source, asked.target, asked.id, iconValue(current.icon, next));
  };
  const named = colour !== null && colour in COLOUR_LABELS;
  return (
    <IconPickerDialog
      title={PICKER_TITLES[asked.target]}
      tabs={['icons', 'characters']}
      initialTab={current && !current.icon.startsWith(LUCIDE_PREFIX) ? 'characters' : 'icons'}
      value={current?.icon ?? null}
      testId="item-icon-picker"
      tint={iconColourCss(colour)}
      header={
        <div className="item-icon-colour" data-testid="item-icon-colour">
          <span className="item-icon-colour-label">Colour</span>
          <ColourPicker
            label="Icon Colour"
            value={colour ?? DEFAULT_COLOUR}
            valueLabel={
              colour === null ? 'Default' : named ? COLOUR_LABELS[colour]! : colour.toUpperCase()
            }
            css={iconColourCss(colour) ?? 'var(--pm-text)'}
            swatches={[
              { value: DEFAULT_COLOUR, label: 'Default', css: 'var(--pm-text)' },
              ...ICON_COLOUR_PRESETS.map((each) => ({
                value: each,
                label: COLOUR_LABELS[each]!,
                css: NOTEBOOK_BADGE_COLOURS[each],
              })),
            ]}
            testId="item-icon-colour-picker"
            onChange={(value) => chooseColour(value.startsWith('#') ? value.slice(0, 7) : value)}
          />
        </div>
      }
      onPick={(value) => {
        setItemIcon(asked.source, asked.target, asked.id, iconValue(value, colour));
        close();
      }}
      onClose={close}
    />
  );
}

/** The Default swatch's value: no colour of its own, the text's. */
const DEFAULT_COLOUR = 'default';

/**
 * Set Icon… and Remove Icon in a note's, folder's or tag's menu, after a separator unless they
 * join the group above (Rename's, in the tree); nothing while no plugin that adds icons is on in
 * its notebook.
 */
export function IconMenuItems({
  target,
  id,
  source,
  testIdPrefix,
  onDone,
  separated = true,
}: {
  readonly target: IconTarget;
  readonly id: string;
  readonly source?: Source | null;
  readonly testIdPrefix: string;
  /** False when they belong to the group above, as beside Rename. */
  readonly separated?: boolean;
  /** Closes the menu. */
  readonly onDone: () => void;
}) {
  const scope = useSource();
  const notebook = source === undefined ? scope : source;
  const can = useCanSetIcon(target, notebook);
  const current = useItemIcon(target, id, notebook);
  if (!can || !notebook) return null;
  return (
    <>
      {separated ? <div className="menu-sep" role="separator" /> : null}
      <MenuItem
        icon="star"
        data-testid={`${testIdPrefix}-set-icon`}
        data-event="item-icon.set"
        aria-haspopup="dialog"
        onClick={() => {
          onDone();
          askForIcon(notebook, target, id);
        }}
      >
        {current ? 'Change Icon…' : 'Set Icon…'}
      </MenuItem>
      {current ? (
        <MenuItem
          icon="close"
          data-testid={`${testIdPrefix}-remove-icon`}
          data-event="item-icon.remove"
          onClick={() => {
            onDone();
            setItemIcon(notebook, target, id, null);
          }}
        >
          Remove Icon
        </MenuItem>
      ) : null}
    </>
  );
}

/** A note's icon where notes of every notebook are listed (Recent Notes, Quick Access, tabs). */
export function NoteIcon({
  noteId,
  size,
  className,
  fallback,
}: {
  readonly noteId: string;
  readonly size: number;
  readonly className?: string | undefined;
  readonly fallback: IconName;
}) {
  const source = useNoteSource(noteId);
  return (
    <ItemIcon
      target="note"
      id={noteId}
      source={source}
      size={size}
      className={className}
      fallback={fallback}
    />
  );
}

/** Set Icon… for a note in a list of every notebook's notes (Quick Access): in its own notebook. */
export function NoteIconMenuItems({
  noteId,
  testIdPrefix,
  onDone,
}: {
  readonly noteId: string;
  readonly testIdPrefix: string;
  readonly onDone: () => void;
}) {
  const source = useNoteSource(noteId);
  return (
    <IconMenuItems
      target="note"
      id={noteId}
      source={source}
      testIdPrefix={testIdPrefix}
      onDone={onDone}
    />
  );
}
