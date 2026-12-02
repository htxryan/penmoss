import { useEffect, useRef, useState, type RefObject } from 'react';
import type { DrawerControl } from './drawer';

/** Which screen is showing, by route and query: the drawer closes whenever it changes. */
export function screenKey(
  route: { readonly name: string; readonly id?: string },
  params: URLSearchParams,
): string {
  return `${route.name}:${route.name === 'note' ? (route.id ?? '') : ''}?${params.toString()}`;
}

/**
 * The phone's drawer (T36, A181): open for one screen, so opening a note, the graph or Trash
 * closes it. Dismissed (not closed by opening something), focus goes back to the app bar's menu
 * button once the page behind is no longer inert; opened, to its own close button in `sidebar`.
 */
export function useDrawer(phone: boolean, screen: string, sidebar: RefObject<HTMLElement | null>) {
  const [shown, setShown] = useState(false);
  const [shownOn, setShownOn] = useState(screen);
  if (shownOn !== screen) {
    setShownOn(screen);
    setShown(false);
  }
  const open = phone && shown && shownOn === screen;
  const returnFocus = useRef(false);
  const dismiss = () => {
    returnFocus.current = true;
    setShown(false);
  };
  const show = () => setShown(true);
  useEffect(() => {
    if (open) {
      sidebar.current?.querySelector<HTMLElement>('.drawer-close')?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      document.querySelector<HTMLElement>('.app-bar [aria-controls="app-sidebar"]')?.focus();
    }
  }, [open, sidebar]);
  const control: DrawerControl = { open, id: 'app-sidebar', show };
  return { open, control, dismiss, show };
}
