/**
 * The app's frame host (PEN-296 T3): one `FrameHost` on this window, the app's theme as the
 * frames see it (its tokens as CSS variables, and light or dark), and the platform's signer.
 * Every runner frame is started from here.
 */
import { FrameHost } from '@penmoss/plugin-runner/host';
import type { FrameTheme } from '@penmoss/plugin-runner/protocol';
import { followTheme, frameTheme as sharedTheme } from '@penmoss/plugins/frame';
import { COLOUR_TOKENS } from '@penmoss/ui/theme';
import type { DesktopFrameRequest } from '../../desktop/bridge';

let host: FrameHost | null = null;

const COLOURS = COLOUR_TOKENS.flatMap((token) => token.css);

/** The window's frame host, made on first use; it follows the theme from then on. */
export function frameHost(): FrameHost {
  if (host) return host;
  const made = new FrameHost(window);
  host = made;
  followTheme(document.documentElement, COLOURS, (theme) => made.broadcast('theme', theme));
  return made;
}

/** The app's colour tokens and fonts as the page has them now, and whether it is dark. */
export const frameTheme = (): FrameTheme => sharedTheme(document.documentElement, COLOURS);

/** A runner URL and its token from the platform, or null where frames can't run. */
export function signFrame(
  grant: DesktopFrameRequest,
): Promise<{ readonly url: string; readonly token: string } | null> {
  const frames = window.penmossDesktop?.frames;
  return frames ? frames.sign(grant) : Promise.resolve(null);
}
