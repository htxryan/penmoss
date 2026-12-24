import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { MENU_ITEMS, menuKeyDown } from './menu-keys';
import { anchoredStyle, fitMenuBelow, pointBox, useAnchoredPlace } from './anchored';
import { useOutsidePress } from './popover';

/**
 * An in-app context menu (T42, #104 item 1, A570), at the pointer or, opened from the keyboard
 * (the context-menu key or Shift+F10), at the row. A WAI-ARIA menu like `Menu`: focus starts on
 * the first item, arrows move, Home and End jump, Escape and Tab close it, and so does a press
 * outside it or choosing an item; `onClose` gives focus back. The Mac app shows no native menu
 * of its own, so the page's `contextmenu` event opens this one there too.
 *
 * Opened from a button (`anchor`, the sidebar's sort order, T52), it sits under it, fixed, so a
 * scrolling sidebar never clips it; a press on the button is the button's own (it closes the
 * menu). Focus starts on the checked item of a choice.
 */
export function ContextMenu({
  label,
  caption,
  x,
  y,
  anchor,
  onClose,
  children,
}: {
  /** The menu's accessible name, e.g. "3 notes: “A”, “B” and “C”". */
  readonly label: string;
  /** Shown above the items: what they act on, e.g. the selected notes (review S1). */
  readonly caption?: string | undefined;
  /** Where it opens, in viewport pixels. */
  readonly x: number;
  readonly y: number;
  /** The button that opened it, if any: presses on it are left to it. */
  readonly anchor?: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Kept inside the window: flipped left of or above the pointer when it would overflow.
  const place = useAnchoredPlace(ref, () => pointBox(x, y), [x, y], { flip: true, gap: 0 });
  // Focus once placed: a hidden element (before it is measured) cannot take it.
  useLayoutEffect(() => {
    if (!place) return;
    const menu = ref.current;
    if (menu) fitMenuBelow(menu);
    const first = menu?.querySelector<HTMLElement>(MENU_ITEMS);
    // A menu of choices starts on the one chosen; any other, on its first item.
    const chosen = first?.hasAttribute('aria-checked')
      ? menu?.querySelector<HTMLElement>('[aria-checked="true"]:not([disabled])')
      : null;
    (chosen ?? first ?? menu)?.focus();
  }, [place]);

  useOutsidePress([ref, anchor], onClose, { capture: true });
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const onBlur = () => close();
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    menuKeyDown(ref.current, event, onClose);
  };

  return (
    <div
      ref={ref}
      className="menu context-menu"
      role="menu"
      tabIndex={-1}
      aria-label={label}
      data-testid="context-menu"
      style={anchoredStyle(place)}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {caption ? (
        // Already the menu's name for screen readers.
        <p className="menu-caption" aria-hidden="true" data-testid="context-menu-caption">
          {caption}
        </p>
      ) : null}
      {children}
    </div>
  );
}
