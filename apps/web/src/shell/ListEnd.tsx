/** The end of a list still growing (`growing-list.tsx`): says when it comes near the view. */
import { useLayoutEffect, useRef } from 'react';

/** How near its end a list grows: a screen or so before it shows. */
const NEAR = '1200px';

/** The nearest ancestor that scrolls, whose edge the end comes near; null for the window. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let each = element.parentElement; each; each = each.parentElement) {
    const { overflowY } = getComputedStyle(each);
    if (overflowY === 'auto' || overflowY === 'scroll') return each;
  }
  return null;
}

export function ListEnd({ onNear }: { readonly onNear: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onNear();
      },
      { root: scrollerOf(element), rootMargin: `${NEAR} 0px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [onNear]);
  return <div ref={ref} aria-hidden="true" data-testid="list-end" />;
}
