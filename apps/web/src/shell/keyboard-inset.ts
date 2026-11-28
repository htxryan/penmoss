/**
 * The on-screen keyboard's height, for the phone's formatting bar (PEN-204). Chrome on Android
 * shrinks the page for the keyboard (`interactive-widget=resizes-content`), so the bar, fixed at
 * the bottom, already sits above it. Safari on an iPhone ignores that and lays the keyboard over
 * the page: only the visual viewport shrinks. `--keyboard-inset` is what the keyboard covers of
 * the page, 0 where the page shrinks itself, and the bar and the note's end move up by it.
 */
export function followKeyboard(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const update = () => {
    const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    root.style.setProperty('--keyboard-inset', `${Math.round(covered)}px`);
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  update();
}
