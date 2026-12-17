/** Icons on notes, folders and tags (PEN-371): where they're drawn, Set Icon… and its picker. */
import type { IconTarget } from '@penmoss/core/item-icons';
import { Icon, type IconName } from '@penmoss/ui/icons';
import { useSyncExternalStore } from 'react';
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

/** An icon's value drawn: a Lucide icon as it loads, or the character. */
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
  const name = lucideName(value);
  const node = useLucideIcon(name);
  const classes = className ? `item-icon ${className}` : 'item-icon';
  if (name === null)
    return (
      <span
        className={`${classes} item-icon-glyph`}
        style={{ fontSize: size, width: size, height: size }}
        aria-hidden="true"
        data-item-icon={value}
      >
        {value}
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
    <span className={classes} data-item-icon={value} aria-hidden="true">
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
  const close = closeAsked;
  if (!open) return null;
  return (
    <IconPickerDialog
      title={PICKER_TITLES[open.target]}
      tabs={['icons', 'characters']}
      initialTab={open.current && !open.current.startsWith(LUCIDE_PREFIX) ? 'characters' : 'icons'}
      value={open.current}
      testId="item-icon-picker"
      onPick={(value) => {
        setItemIcon(open.source, open.target, open.id, value);
        close();
      }}
      onClose={close}
    />
  );
}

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
