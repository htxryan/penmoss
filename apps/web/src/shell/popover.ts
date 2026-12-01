/**
 * A popover beside a button (T51 items 9 and 10: the glyph and colour pickers): open and
 * closed, closed by Escape, by a press outside it and by focus leaving it, focus given back
 * to its button when Escape closes it. And arrow keys across a grid of choices.
 */
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';

import { gridLayout, gridStep } from './icon-grid';

/** A grid laid out only to step through it: where its rows sit does not matter. */
const NO_METRICS = { head: 0, cell: 0 } as const;

/** What a press outside leaves alone: a panel, the button or passage that opened it. */
type Inside = RefObject<Element | null> | undefined;

/**
 * Calls `onOutside` on a pointer down outside every one of `inside`, while `active`: how menus,
 * popovers and panels close on a press elsewhere. `capture` hears it before the page's own
 * handlers do (a menu over the note, whose editor would take the press), else after them. The
 * latest `inside` and `onOutside` are used, so they need not be stable.
 */
export function useOutsidePress(
  inside: readonly Inside[],
  onOutside: (target: Node) => void,
  {
    active = true,
    capture = false,
  }: { readonly active?: boolean; readonly capture?: boolean } = {},
): void {
  const pressed = useEffectEvent((target: Node) => {
    if (inside.some((ref) => ref?.current?.contains(target))) return;
    onOutside(target);
  });
  useEffect(() => {
    if (!active) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node) pressed(event.target);
    };
    document.addEventListener('pointerdown', onDown, capture);
    return () => document.removeEventListener('pointerdown', onDown, capture);
  }, [active, capture]);
}

export interface PopoverOptions {
  /**
   * Runs as it closes, by any way, while its panel is still there: the colour picker keeps a
   * hex typed but not yet entered (T51 review), which a press outside would otherwise lose, as
   * the field goes without a blur.
   */
  readonly beforeClose?: () => void;
}

export function usePopover<Panel extends HTMLElement = HTMLDivElement>(
  options: PopoverOptions = {},
) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<Panel>(null);
  const beforeClose = useRef(options.beforeClose);
  useLayoutEffect(() => {
    beforeClose.current = options.beforeClose;
  });
  const close = useCallback((refocus: boolean) => {
    beforeClose.current?.();
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);
  useOutsidePress([panel, button], () => close(false), { active: open });
  useEffect(() => {
    if (!open) return;
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !panel.current?.contains(target) &&
        !button.current?.contains(target)
      ) {
        close(false);
      }
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [open, close]);
  /** On the panel: Escape closes it (and nothing behind it hears the key). */
  const onPanelKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  };
  return { open, setOpen, button, panel, close, onPanelKeyDown };
}

/**
 * Arrow keys, Home, End and Page Up or Down across the buttons of a grid (`[data-grid-item]`
 * inside it), `columns` wide, as the icon picker moves (`gridStep`, A1568): the one moved to
 * takes focus, and the key goes no further.
 */
export function onGridKeyDown(event: KeyboardEvent<HTMLElement>, columns: number): void {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-grid-item]')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  const next = gridStep(gridLayout([{ label: null, items }], columns, NO_METRICS), at, event.key);
  if (next === null) return;
  event.preventDefault();
  event.stopPropagation();
  for (const [index, item] of items.entries()) item.tabIndex = index === next ? 0 : -1;
  items[next]!.focus();
}
