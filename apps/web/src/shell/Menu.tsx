import { Icon, type IconName } from '@penmoss/ui/icons';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { MENU_ITEMS, menuKeyDown } from './menu-keys';
import { usePopover } from './popover';

/**
 * A menu button with a WAI-ARIA menu (T15, T36): arrows move between items,
 * Home and End jump, Escape and Tab close it and give focus back to the
 * button. Choosing an item closes it. On a phone it opens as a sheet from the
 * bottom of the screen (shell/narrow.css, `.menu[data-sheet]`), over a scrim.
 *
 * Items are the caller's own buttons, `role="menuitem"` (or
 * `menuitemcheckbox`), each running its command through the registry.
 */
export function Menu({
  label,
  icon,
  text,
  title,
  testId,
  className = 'icon-btn',
  iconSize = 16,
  sheet = false,
  face,
  disabled = false,
  setting,
  'data-event': event,
  onOpenChange,
  children,
}: {
  /** The button's accessible name and the menu's. */
  readonly label: string;
  readonly icon: IconName;
  /** Visible text beside the icon (absent: an icon button). */
  readonly text?: string;
  /** Tooltip (data-tip, shell/Tooltip.tsx); the label by default. */
  readonly title?: string;
  readonly testId?: string;
  readonly className?: string;
  readonly iconSize?: number;
  /** Opens as a bottom sheet on a phone. */
  readonly sheet?: boolean;
  /** The button's whole content, in place of the icon and text (Add Notebook's account switcher). */
  readonly face?: ReactNode;
  /** The button can't be pressed (a list that is full). */
  readonly disabled?: boolean;
  /** Its anchor for Settings search (`data-setting`), on a settings page. */
  readonly setting?: string;
  /** Its opener's own tracked id (PEN-137, PEN-175), a literal at the caller. */
  readonly 'data-event': string;
  /** Told when its button opens or closes the menu (the phone's Block Actions starts afresh). */
  readonly onOpenChange?: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const { open, setOpen: setOpenState, button: buttonRef, panel: menuRef } = usePopover();
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const id = useId();

  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>(MENU_ITEMS)?.focus();
  }, [open, menuRef]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) =>
    menuKeyDown(menuRef.current, event, close);

  // An item ran (its own click handler first, inside the user's gesture): close the menu.
  const onMenuClick = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('[role^="menuitem"]')) close();
  };

  return (
    <div className="menu-anchor">
      <button
        ref={buttonRef}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={text || face ? undefined : label}
        data-tip={text || face ? title : (title ?? label)}
        data-ui="menu"
        data-event={event}
        data-testid={testId}
        disabled={disabled}
        data-setting={setting}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {face ?? <Icon name={icon} size={iconSize} />}
        {text && !face ? (
          <>
            <span>{text}</span>
            <Icon name="chevD" size={12} className="xs" />
          </>
        ) : null}
      </button>
      {open ? (
        <>
          {sheet ? <div className="menu-scrim" aria-hidden="true" /> : null}
          <div
            ref={menuRef}
            id={id}
            className="menu"
            role="menu"
            aria-label={label}
            data-sheet={sheet ? '' : undefined}
            onKeyDown={onMenuKeyDown}
            onClick={onMenuClick}
          >
            {children}
          </div>
        </>
      ) : null}
    </div>
  );
}

/**
 * One item of a menu (`Menu`, `ContextMenu`): its icon and label, `danger` for a destructive one,
 * and a `hint` after the label where keycaps go (a click gesture, as `OpenNoteItems` shows). Its other props (an `onClick`, a `data-testid`, `disabled`) go on the button as they are.
 */
export function MenuItem({
  icon,
  danger = false,
  hint,
  children,
  'data-event': event,
  'data-command': command,
  ...button
}: {
  /** Absent: the label alone (a menu of text styles, as Android's). */
  readonly icon?: IconName;
  readonly danger?: boolean;
  readonly hint?: ReactNode;
  readonly children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'role' | 'className' | 'children'> & {
    readonly 'data-testid'?: string | undefined;
    readonly 'data-sort'?: string | undefined;
  } & (
    | {
        /** Its own tracked id (PEN-137, PEN-175), unless it runs a command. */
        readonly 'data-event': string;
        readonly 'data-command'?: string | undefined;
      }
    | {
        /** The command it runs, counted by its run. */
        readonly 'data-command': string;
        readonly 'data-event'?: string | undefined;
      }
  )) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={danger ? 'menu-item danger' : 'menu-item'}
      data-ui="item"
      data-event={event}
      data-command={command}
      {...button}
    >
      {icon ? <Icon name={icon} /> : null}
      <span className="menu-label">{children}</span>
      {hint}
    </button>
  );
}

/**
 * An item that opens a flyout of its own items (PEN-341: the folder menu's New): beside the menu
 * on hover, a click, → or Enter; ← or Escape closes it and gives focus back to the item. On a
 * phone's sheet its items show under it instead (shell/narrow.css).
 */
export function SubMenu({
  icon,
  label,
  children,
  'data-testid': testId,
  'data-event': event,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly children: ReactNode;
  readonly 'data-testid'?: string;
  /** Its own tracked id (PEN-137), as an item's. */
  readonly 'data-event': string;
}) {
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const item = useRef<HTMLButtonElement>(null);
  const flyout = useRef<HTMLDivElement>(null);
  const id = useId();
  const show = (focus: boolean) => {
    setOpen(true);
    if (focus) {
      requestAnimationFrame(() =>
        flyout.current?.querySelector<HTMLElement>(MENU_ITEMS)?.focus(),
      );
    }
  };
  const hide = () => {
    setOpen(false);
    item.current?.focus();
  };
  // Kept in the window: it opens to the left when the right has no room.
  useLayoutEffect(() => {
    if (!open || !flyout.current) return;
    const box = flyout.current.getBoundingClientRect();
    if (box.right > window.innerWidth - 4 && !flip) setFlip(true);
  }, [open, flip]);
  useEffect(() => {
    if (!open) setFlip(false);
  }, [open]);
  return (
    <div
      className="menu-sub"
      onMouseEnter={() => show(false)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={item}
        type="button"
        role="menuitem"
        tabIndex={-1}
        className="menu-item"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-ui="item"
        data-event={event}
        data-testid={testId}
        onClick={(click) => {
          // Opens its flyout; the menu stays.
          click.stopPropagation();
          show(true);
        }}
        onKeyDown={(key) => {
          if (key.key === 'ArrowRight' || key.key === 'Enter' || key.key === ' ') {
            key.preventDefault();
            key.stopPropagation();
            show(true);
          }
        }}
      >
        <Icon name={icon} />
        <span className="menu-label">{label}</span>
        <Icon name="chevR" size={12} className="menu-sub-chev" />
      </button>
      {open ? (
        <div
          ref={flyout}
          id={id}
          className="menu menu-flyout"
          role="menu"
          aria-label={label}
          data-flip={flip ? '' : undefined}
          data-testid={testId ? `${testId}-flyout` : undefined}
          onKeyDown={(key) => {
            key.stopPropagation();
            if (key.key === 'ArrowLeft' || key.key === 'Escape') {
              key.preventDefault();
              hide();
              return;
            }
            menuKeyDown(flyout.current, key, hide);
          }}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
