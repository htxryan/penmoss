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
import { anchoredStyle, fitMenuBelow, useAnchoredPlace } from './anchored';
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
  fixed = false,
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
  /** Places the menu in the viewport via `position: fixed`, for buttons inside clipping boxes. */
  readonly fixed?: boolean;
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
  const place = useAnchoredPlace(
    menuRef,
    () => (open && fixed ? buttonRef.current?.getBoundingClientRect() : null),
    [open, fixed],
    { flip: true, gap: 4 },
  );

  // After each draw: a menu's items can come later (a page's Open In apps).
  useLayoutEffect(() => {
    if (open && !sheet && menuRef.current && (!fixed || place)) fitMenuBelow(menuRef.current);
  });

  useEffect(() => {
    if (!open) return;
    if (fixed && !place) return;
    menuRef.current?.querySelector<HTMLElement>(MENU_ITEMS)?.focus();
  }, [open, fixed, place, menuRef]);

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
            data-fixed={fixed ? '' : undefined}
            style={fixed ? anchoredStyle(place) : undefined}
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
/** How long a flyout stays while the pointer, heading for it, rests outside it. */
const SUBMENU_REST_MS = 400;

/** Whether [at] is in the triangle [a] [b] [c]: the pointer heading from [a] for a flyout's edge. */
function towards(
  at: { readonly x: number; readonly y: number },
  a: { readonly x: number; readonly y: number },
  b: { readonly x: number; readonly y: number },
  c: { readonly x: number; readonly y: number },
): boolean {
  const side = (p: typeof at, q: typeof at, r: typeof at) =>
    (p.x - r.x) * (q.y - r.y) - (q.x - r.x) * (p.y - r.y);
  const [d1, d2, d3] = [side(at, a, b), side(at, b, c), side(at, c, a)];
  const negative = d1 < 0 || d2 < 0 || d3 < 0;
  const positive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(negative && positive);
}

/** Between a menu and its flyout, and how far above its item the flyout starts (controls.css). */
const FLYOUT_GAP = 4;
const FLYOUT_RISE = 5;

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
  const item = useRef<HTMLButtonElement>(null);
  const flyout = useRef<HTMLDivElement>(null);
  const closing = useRef<(() => void) | null>(null);
  const id = useId();
  const stay = () => {
    closing.current?.();
    closing.current = null;
  };
  useEffect(() => stay, []);
  /**
   * The pointer left New and its flyout: the flyout stays while the pointer heads for it (inside
   * the triangle from where it was to the flyout's near edge, as menus on the Mac do), and closes
   * once it turns away or rests elsewhere.
   */
  const leave = (from: { readonly x: number; readonly y: number }) => {
    stay();
    const box = flyout.current?.getBoundingClientRect();
    if (!box) return setOpen(false);
    const near = flyout.current?.dataset['flip'] === undefined ? box.left : box.right;
    let last = from;
    let rest: ReturnType<typeof setTimeout> | null = null;
    const close = () => {
      stay();
      setOpen(false);
    };
    const wait = () => {
      if (rest) clearTimeout(rest);
      rest = setTimeout(close, SUBMENU_REST_MS);
    };
    const move = (event: globalThis.MouseEvent) => {
      const at = { x: event.clientX, y: event.clientY };
      if (!towards(at, last, { x: near, y: box.top - 4 }, { x: near, y: box.bottom + 4 })) {
        close();
        return;
      }
      last = at;
      wait();
    };
    document.addEventListener('mousemove', move);
    wait();
    closing.current = () => {
      document.removeEventListener('mousemove', move);
      if (rest) clearTimeout(rest);
    };
  };
  const show = (focus: boolean) => {
    stay();
    setOpen(true);
    if (focus) {
      requestAnimationFrame(() => flyout.current?.querySelector<HTMLElement>(MENU_ITEMS)?.focus());
    }
  };
  const hide = () => {
    setOpen(false);
    item.current?.focus();
  };
  // Kept in the window: it opens to the left when the right has no room, and higher when the
  // window ends below it.
  useLayoutEffect(() => {
    const box = flyout.current;
    const opener = item.current;
    // On a phone's sheet it is under its item, in the sheet.
    if (!open || !box || !opener || getComputedStyle(box).position === 'static') return;
    const wanted = () => {
      const at = opener.getBoundingClientRect();
      const flip = at.right + FLYOUT_GAP + box.offsetWidth > window.innerWidth - 4;
      const lowest = window.innerHeight - 4 - box.offsetHeight;
      return { at, flip, top: Math.max(4, Math.min(at.top - FLYOUT_RISE, lowest)) };
    };
    const { at, flip, top } = wanted();
    if (flip) box.dataset['flip'] = '';
    const menu = opener.closest<HTMLElement>('.menu');
    if (menu?.dataset['scrolls'] === undefined && menu?.dataset['fixed'] === undefined) {
      if (top < at.top - FLYOUT_RISE) box.style.top = `${top - at.top}px`;
      return;
    }
    // A menu that scrolls would clip it: beside its item in the window instead, and it follows.
    Object.assign(box.style, { animation: 'none', position: 'fixed', right: 'auto' });
    const beside = () => {
      const { at, flip, top } = wanted();
      const left = flip ? at.left - FLYOUT_GAP - box.offsetWidth : at.right + FLYOUT_GAP;
      Object.assign(box.style, { top: '0', left: '0' });
      const from = box.getBoundingClientRect();
      Object.assign(box.style, { top: `${top - from.top}px`, left: `${left - from.left}px` });
    };
    beside();
    menu.addEventListener('scroll', beside);
    return () => menu.removeEventListener('scroll', beside);
  }, [open]);
  return (
    <div
      className="menu-sub"
      onMouseEnter={() => show(false)}
      onMouseLeave={(event) => (open ? leave({ x: event.clientX, y: event.clientY }) : undefined)}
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
