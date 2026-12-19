import { parseRoute } from '../router';
import type { ShellRoute } from '../shell/ShellPage';

/**
 * A path as the shell's route, its query and its fragment: a link to a note's `#heading` (a relay
 * link, a `penmoss://` link) keeps its heading in the tab's path.
 */
export function routeOf(path: string): {
  readonly route: ShellRoute;
  readonly params: URLSearchParams;
  readonly fragment: string | null;
} {
  const hashAt = path.indexOf('#');
  const fragment = hashAt < 0 ? null : decodeFragment(path.slice(hashAt + 1));
  const beforeHash = hashAt < 0 ? path : path.slice(0, hashAt);
  const at = beforeHash.indexOf('?');
  const pathname = at < 0 ? beforeHash : beforeHash.slice(0, at);
  const route = parseRoute(pathname);
  const params = new URLSearchParams(at < 0 ? '' : beforeHash.slice(at + 1));
  if (route.name === 'settings' || route.name === 'window') {
    return { route: { name: 'home' }, params, fragment };
  }
  return { route, params, fragment };
}

function decodeFragment(raw: string): string | null {
  if (raw === '') return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
