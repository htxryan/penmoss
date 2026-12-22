/**
 * Keeps the keys going to a frame that has focus (PEN-423). The frame is of another origin, so
 * another process, and as it takes focus while it loads, the page and the browser can end up
 * disagreeing: the frame is the page's focused element, yet the browser sends every key to the
 * page around it, even after a click in the frame. Escape and Excalidraw's shortcuts then did
 * nothing, in about 2 of 100 openings on CI's runners.
 *
 * It shows as the window taking focus while the frame is its focused element: when focus really
 * goes to a frame, the window loses it. Leaving the frame and focusing it again settles it.
 *
 * A ref callback: `<iframe ref={keepFrameFocus}>`.
 */
export function keepFrameFocus(frame: HTMLIFrameElement | null): (() => void) | undefined {
  const view = frame?.ownerDocument.defaultView;
  if (!frame || !view) return undefined;
  const focusedHere = () => frame.ownerDocument.activeElement === frame;
  const onFocus = () => {
    if (!focusedHere()) return;
    // After this event: the browser is still moving focus while it runs.
    view.setTimeout(() => {
      if (!focusedHere()) return;
      frame.blur();
      frame.focus();
    });
  };
  view.addEventListener('focus', onFocus);
  return () => view.removeEventListener('focus', onFocus);
}
