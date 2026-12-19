/**
 * Deep links & Universal Links (T29, PEN-351, PEN-353):
 * - `penmoss://note/<id>[#<fragment>]` opens a note (ULID or PEN-69 short id)
 * - `https://app.penmoss.app/app/notes/<id>[#<fragment>]` and
 *   `https://mcp.penmoss.app/app/notes/<id>[#<fragment>]` open a note via Universal Links
 * - `penmoss://capture` opens the capture window (T30)
 * Anything else is ignored: a link is data from whatever app sent it.
 */
import { noteRoutePath, parseDeepLinkUrl } from '@penmoss/core/penmoss-links';
import { DEEP_LINK_SCHEME } from './config';

type DeepLink = { readonly kind: 'path'; readonly path: string } | { readonly kind: 'capture' };

export function parseDeepLink(link: string): DeepLink | null {
  const parsed = parseDeepLinkUrl(link);
  if (!parsed) return null;
  if (parsed.kind === 'capture') return { kind: 'capture' };
  return { kind: 'path', path: noteRoutePath(parsed.id, parsed.fragment) };
}

/** The deep link among a process's arguments (Linux and Windows pass it on the command line). */
export function deepLinkFromArgv(argv: readonly string[]): string | null {
  return argv.find((arg) => arg.startsWith(`${DEEP_LINK_SCHEME}://`)) ?? null;
}
