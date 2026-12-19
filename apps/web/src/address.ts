/**
 * The app's paths and the browser's address (PEN-200, A1710). The Mac app, the phone and the dev
 * server serve the app at the origin's root, so a path is its address. A relay serves it under
 * `/app/` (Vite's `base`), so the app's `/notes/<id>` is the address `/app/notes/<id>`: read from
 * the address with `appPath`, and write to it with `addressOf`. The app's own code only ever sees
 * its paths.
 */
// Read loosely: the Mac app's main process typechecks this file too, without Vite's types.
const BASE = ((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/').replace(
  /\/+$/,
  '',
);

/** The app's path for `pathname` under `base` (no trailing slash; '' at the root). */
export function pathUnder(base: string, pathname: string): string {
  if (!base) return pathname;
  if (pathname === base) return '/';
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname;
}

/** The address of the app's `path` (with its query) under `base`. */
export const addressUnder = (base: string, path: string): string =>
  base && path.startsWith('/') ? base + path : path;

/** The app's path for an address's `pathname`: the base taken off. */
export const appPath = (pathname: string = window.location.pathname): string =>
  pathUnder(BASE, pathname);

/** The app's path, query and `#fragment` now. */
export const appLocation = (): string => appPath() + window.location.search + window.location.hash;

/** The address of one of the app's paths (with its query): the base put on. */
export const addressOf = (path: string): string => addressUnder(BASE, path);
