/**
 * Where a plug-in in the notebook came from (PEN-296 T9): Install from GitHub writes
 * `penmoss-origin.json` beside its manifest, naming the repository and the release (or the branch
 * and commit) it took, so Check for Updates can compare it with what GitHub has now. A plug-in an
 * agent or git put there has none, and is never checked.
 */

/** The file in a plug-in's folder that says where it came from. */
export const ORIGIN_FILE = 'penmoss-origin.json';

export interface PluginOrigin {
  /** `owner/name` on GitHub. */
  readonly repo: string;
  /** The release's tag; null when it was taken from a branch. */
  readonly release: string | null;
  /** The branch, when it was taken from one. */
  readonly branch: string | null;
  /** The commit the branch was at. */
  readonly commit: string | null;
}

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

const text = (value: unknown, max = 200): string | null =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;

/** `owner/name` from what someone typed or pasted: `owner/name` or a github.com address. */
export function parseRepo(input: string): string | null {
  let rest = input.trim();
  rest = rest.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '');
  rest = rest.replace(/^git@github\.com:/i, '');
  const [owner, name] = rest.split(/[/?#]/);
  if (!owner || !name) return null;
  const repo = `${owner}/${name.replace(/\.git$/i, '')}`;
  return REPO.test(repo) && !repo.endsWith('/.') && !repo.endsWith('/..') ? repo : null;
}

/** An origin file's text read, or null when it isn't one. */
export function parseOrigin(stored: string | null | undefined): PluginOrigin | null {
  if (!stored) return null;
  try {
    const json = JSON.parse(stored) as Record<string, unknown> | null;
    if (!json || typeof json !== 'object') return null;
    const repo = text(json['repo']);
    if (!repo || !REPO.test(repo)) return null;
    const release = text(json['release']);
    const branch = text(json['branch']);
    const commit = text(json['commit'], 64);
    if (!release && !(branch && commit)) return null;
    return { repo, release, branch, commit };
  } catch {
    return null;
  }
}

/** The origin file's text. */
export function originText(origin: PluginOrigin): string {
  return `${JSON.stringify(origin, null, 2)}\n`;
}

/** What a version is called: the release's tag, or the branch at its commit (`main @1a2b3c4`). */
export function originVersion(origin: PluginOrigin): string {
  return origin.release ?? `${origin.branch ?? ''} @${(origin.commit ?? '').slice(0, 7)}`;
}

/** Whether `latest` is something other than what `installed` took. */
export function isNewer(installed: PluginOrigin, latest: PluginOrigin): boolean {
  if (installed.repo.toLowerCase() !== latest.repo.toLowerCase()) return true;
  if (latest.release) return latest.release !== installed.release;
  return installed.release !== null || latest.commit !== installed.commit;
}

/** What a plug-in already in the notebook is, as far as installing over it goes. */
interface Installed {
  readonly shipped: boolean;
  readonly manifest: { readonly name: string };
  readonly origin?: PluginOrigin;
}

/**
 * Why `origin`'s plug-in can't go over `there`, the one the notebook has with the same id, or
 * null when it may: it is an update only from the same repository. Another repository's, or one
 * over a plug-in put there by hand or an agent, would replace its code on every device that has
 * it on, so it is refused until that one is removed.
 */
export function installClash(there: Installed | undefined, origin: PluginOrigin): string | null {
  if (!there) return null;
  if (there.shipped) return `${there.manifest.name} comes with Penmoss: its id is taken.`;
  const from = there.origin?.repo;
  if (from && from.toLowerCase() === origin.repo.toLowerCase()) return null;
  return from
    ? `The notebook has ${there.manifest.name} from github.com/${from} with the same id. Remove it to install this one.`
    : `The notebook has ${there.manifest.name}, added without GitHub, with the same id. Remove it to install this one.`;
}
