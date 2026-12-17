/**
 * What every plugin frame the app makes is allowed (PEN-296 T3, PEN-359): scripts and forms in an
 * opaque origin, and fullscreen. Fullscreen is delegated so a page's `<video controls>` and a
 * `requestFullscreen()` after a click work; the browser still asks for a click and shows how to
 * leave, so the sandbox is unchanged. Every frame below a plugin's must allow it too.
 */
export const FRAME_SANDBOX = 'allow-scripts allow-forms';

/** The frame's `allow` attribute: the permissions policy it delegates. */
export const FRAME_ALLOW = 'fullscreen';
