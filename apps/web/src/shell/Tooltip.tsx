import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { placeTip, type Box } from './tooltip-place';
import { useTooltipDelay } from './tooltip-state';

interface Shown {
  readonly text: string;
  readonly anchor: Box;
}

/**
 * One tooltip for the whole app (T36, A189). A control with `data-tip` shows
 * it after the mouse rests on it as long as Settings → Appearance → Show Tooltips
 * After says (1 second unset, never on hover with Never; PEN-70, A1247), or
 * at once when it gets keyboard focus; it goes on pointer down, Escape, scroll
 * and blur. Moving on to the next control waits the full delay again. The control's name is its
 * `aria-label` (and shortcut, `aria-keyshortcuts`), so the tooltip is hidden
 * from assistive technology. It is drawn in a layer of its own, so a
 * scrolling sidebar or a sticky header never clips it, and unlike `title` it
 * shows for keyboard focus and in the app's own style. A list row's tip
 * (`data-tip-on="hover"`) adds facts, not the row's name, and shows on hover
 * only.
 */
export function TooltipLayer() {
  const [shown, setShown] = useState<Shown | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ReturnType<typeof placeTip> | null>(null);
  // Read by the listeners at each hover, so a change (here or by sync) applies to the next one
  // without registering them again.
  const { delay } = useTooltipDelay();
  const delayNow = useEffectEvent(() => delay);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let current: HTMLElement | null = null;
    let source: 'hover' | 'focus' | null = null;
    // Focus restored synchronously or in a React unmount effect after closing a dialog or a menu
    // with Escape, Enter or a scrim press must not flash a tooltip on the opener (such as + on the
    // empty home screen); any other key clears the window at once, so Tab still shows it.
    let suppressFocus = false;
    let suppressTimer: ReturnType<typeof setTimeout> | null = null;
    const clearSuppressFocus = () => {
      if (suppressTimer !== null) clearTimeout(suppressTimer);
      suppressTimer = null;
      suppressFocus = false;
    };
    const suppressFocusTick = () => {
      if (suppressTimer !== null) clearTimeout(suppressTimer);
      suppressFocus = true;
      suppressTimer = setTimeout(() => {
        suppressTimer = null;
        suppressFocus = false;
      }, 150);
    };
    // Its words can change while it shows: Comments' icon, focused as its panel opens, closes it.
    const changes = new MutationObserver(() => {
      if (current?.isConnected && current.dataset['tip']) show(current);
      else hide();
    });
    const hide = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      current = null;
      source = null;
      changes.disconnect();
      delete document.documentElement.dataset['tipHover'];
      setShown(null);
    };
    const show = (element: HTMLElement) => {
      const text = element.dataset['tip'];
      if (!text || element.getAttribute('aria-expanded') === 'true') return;
      changes.disconnect();
      changes.observe(element, { attributeFilter: ['data-tip'] });
      const rect = element.getBoundingClientRect();
      setShown({
        text,
        anchor: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
      });
    };
    const tipOf = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const element = tipOf(event.target);
      if (element === current && source === 'hover') return;
      hide();
      if (!element) return;
      current = element;
      source = 'hover';
      // A page in a frame of its own process takes the pointer without this document hearing that
      // it left the control, so the tooltip stayed up. Frames let the pointer through (controls.css)
      // until the next move lands here and hides it.
      document.documentElement.dataset['tipHover'] = '';
      const wait = delayNow();
      // Never: no tooltip on hover (keyboard focus still shows one).
      if (wait === null) return;
      timer = setTimeout(() => {
        if (current !== element || !element.isConnected) {
          hide();
          return;
        }
        show(element);
      }, wait);
    };
    // Moving off a tipped control into a -webkit-app-region: drag surface (the empty tab strip or
    // Home on Mac) or outside the window fires pointerout with relatedTarget null and no
    // pointerover, so hover timers and shown tooltips must clear here too.
    const onPointerOut = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || source !== 'hover' || !current) return;
      if (tipOf(event.target) !== current) return;
      if (tipOf(event.relatedTarget) === current) return;
      hide();
    };
    const onPointerLeave = () => {
      if (source === 'hover') hide();
    };
    const onPointerDown = () => {
      suppressFocusTick();
      hide();
    };
    const onFocusIn = (event: FocusEvent) => {
      const element = tipOf(event.target);
      if (element !== event.target) return;
      hide();
      if (suppressFocus) return;
      // A row's extra facts (A573) show on hover only: arrowing through a list would show one
      // per row.
      if (element && element.matches(':focus-visible') && element.dataset['tipOn'] !== 'hover') {
        current = element;
        source = 'focus';
        show(element);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        suppressFocusTick();
        hide();
      } else if (event.key === 'Enter') {
        suppressFocusTick();
      } else {
        clearSuppressFocus();
      }
    };
    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      clearSuppressFocus();
      hide();
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!shown || !tip) {
      setPlace(null);
      return;
    }
    setPlace(
      placeTip(
        shown.anchor,
        { width: tip.offsetWidth, height: tip.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [shown]);

  if (!shown) return null;
  return (
    <div
      ref={tipRef}
      className="tooltip"
      aria-hidden="true"
      data-testid="tooltip"
      data-side={place?.side}
      style={
        place
          ? { left: place.left, top: place.top }
          : // Measured at the window's corner: at the control's own place, one near the
            // right edge squeezed the tip into wrapping before it was placed (T51).
            { left: 0, top: 0, visibility: 'hidden' }
      }
    >
      {shown.text}
    </div>
  );
}
