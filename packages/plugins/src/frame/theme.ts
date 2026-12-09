/**
 * The app's theme as a frame sees it (PEN-296 T3): its colour tokens and type as CSS variables,
 * read from the host page's root, and whether it is dark. Each platform's host page has the
 * app's theme on its root (the web app's, Android's plug-in page as the app sends it).
 */
import type { FrameTheme } from '@penmoss/plugin-runner/protocol';

/** The fonts and the type roles' sizes, so a plug-in can set text as the app does. */
const TYPE_VARS = [
  '--pm-font',
  '--pm-font-body',
  '--pm-mono',
  '--pm-text-body',
  '--pm-text-meta',
  '--pm-text-help',
  '--pm-text-code',
  '--pm-text-page-title',
  '--pm-text-group-head',
  // The roles Pages' own controls use (PEN-297 T6), with their weights.
  '--pm-text-item',
  '--pm-text-field',
  '--pm-text-badge',
  '--pm-text-dialog-title',
  '--pm-weight-regular',
  '--pm-weight-semibold',
  '--pm-weight-badge',
  '--pm-weight-dialog-title',
];

/** The theme on `root` now: `colours` names the colour tokens' CSS variables. */
export function frameTheme(root: HTMLElement, colours: readonly string[]): FrameTheme {
  const style = getComputedStyle(root);
  const vars: Record<string, string> = {};
  for (const name of [...colours, ...TYPE_VARS]) {
    const value = style.getPropertyValue(name).trim();
    if (value) vars[name] = value;
  }
  return { dark: root.getAttribute('data-mode') === 'dark', vars };
}

/** Calls `changed` with the theme each time `root`'s changes; returns the way to stop. */
export function followTheme(
  root: HTMLElement,
  colours: readonly string[],
  changed: (theme: FrameTheme) => void,
): () => void {
  let last = JSON.stringify(frameTheme(root, colours));
  const observer = new MutationObserver(() => {
    const theme = frameTheme(root, colours);
    const now = JSON.stringify(theme);
    if (now === last) return;
    last = now;
    changed(theme);
  });
  observer.observe(root, { attributes: true, attributeFilter: ['style', 'class', 'data-mode'] });
  return () => observer.disconnect();
}
