/**
 * The app's frame host (PEN-296 T3): one `FrameHost` on this window, the app's theme as the
 * frames see it (its tokens as CSS variables, and light or dark), and the platform's signer.
 * Every runner frame is started from here.
 */
import { FrameHost } from '@penmoss/plugin-runner/host';
import type { FrameTheme } from '@penmoss/plugin-runner/protocol';
import { COLOUR_TOKENS } from '@penmoss/ui/theme';
import type { DesktopFrameRequest } from '../../desktop/bridge';

let host: FrameHost | null = null;
let observer: MutationObserver | null = null;

/** The window's frame host, made on first use; it follows the theme from then on. */
export function frameHost(): FrameHost {
  if (host) return host;
  host = new FrameHost(window);
  let last = JSON.stringify(frameTheme());
  observer = new MutationObserver(() => {
    const theme = frameTheme();
    const now = JSON.stringify(theme);
    if (now === last) return;
    last = now;
    host?.broadcast('theme', theme);
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'class', 'data-mode'],
  });
  return host;
}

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
];

/** The app's colour tokens and fonts as the page has them now, and whether it is dark. */
export function frameTheme(): FrameTheme {
  const style = getComputedStyle(document.documentElement);
  const vars: Record<string, string> = {};
  for (const name of [...COLOUR_TOKENS.flatMap((token) => token.css), ...TYPE_VARS]) {
    const value = style.getPropertyValue(name).trim();
    if (value) vars[name] = value;
  }
  return { dark: document.documentElement.getAttribute('data-mode') === 'dark', vars };
}

/** A runner URL and its token from the platform, or null where frames can't run. */
export function signFrame(
  grant: DesktopFrameRequest,
): Promise<{ readonly url: string; readonly token: string } | null> {
  const frames = window.penmossDesktop?.frames;
  return frames ? frames.sign(grant) : Promise.resolve(null);
}
