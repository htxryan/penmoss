import { useEffect, useState } from 'react';

/**
 * The element's rendered width in CSS px while `on`, followed as it changes (a drag of its edge,
 * the window's size); undefined while off.
 */
export function useRenderedWidth(ref: { readonly current: HTMLElement | null }, on: boolean) {
  const [width, setWidth] = useState<number | undefined>(undefined);
  useEffect(() => {
    const element = ref.current;
    if (!on || !element) {
      setWidth(undefined);
      return;
    }
    const measure = () => setWidth(Math.round(element.getBoundingClientRect().width));
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [ref, on]);
  return width;
}
