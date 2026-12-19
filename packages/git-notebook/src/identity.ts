/**
 * A notebook's own commit identity (#170 F6), as the Mac, Android and the CLI take it: plain
 * text only (#174 review). Android's `GitNotebooks.setAuthor` keeps the same rules. Also what a
 * token and its user name may be.
 */

/** What no commit name or email holds (#174 review): controls (NUL too), bidi and format characters. */
const IDENTITY_INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** A commit name: one line of plain text, at most 200 characters, without `<` or `>`. */
export function validCommitName(name: string): boolean {
  return (
    name.length > 0 && name.length <= 200 && !IDENTITY_INVISIBLE.test(name) && !/[<>]/.test(name)
  );
}

/** A commit email: an address of plain text, at most 254 characters. */
export function validCommitEmail(email: string): boolean {
  return (
    email.length <= 254 &&
    !IDENTITY_INVISIBLE.test(email) &&
    /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/u.test(email)
  );
}

/**
 * A git personal access token, or a writer secret, as the Mac app and the CLI keep one: nothing
 * a keychain command must quote. Android's `GitNotebooks.kt` keeps the same rule.
 */
export function isTokenText(text: string): boolean {
  return /^[A-Za-z0-9_.~+/=-]{8,1000}$/.test(text);
}

/** A token's user name: no quoting, nothing a URL or a credential prompt treats specially. */
export function isTokenUser(text: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(text);
}

/** A GitHub account as `GET /user` names it: what its no-reply address is made from (PEN-399). */
export interface GitHubAccount {
  readonly id: number;
  readonly login: string;
  /** The account's display name, when it has one. */
  readonly name?: string | null;
}

/** A GitHub account from `GET /user`'s answer, or null when it is not one. */
export function gitHubAccount(value: unknown): GitHubAccount | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, login, name } = value as Record<string, unknown>;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof login !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(login)) return null;
  const clean = typeof name === 'string' ? name.trim() : '';
  return { id, login, name: clean && validCommitName(clean) ? clean : null };
}

/**
 * A GitHub account's no-reply address (PEN-399): `<id>+<login>@users.noreply.github.com`, which
 * GitHub links to the account and never refuses as a private email (GH007).
 */
export function noReplyEmail(account: GitHubAccount): string {
  return `${account.id}+${account.login}@users.noreply.github.com`;
}

/** Whether an email is a GitHub no-reply address, either form. */
export function isNoReplyEmail(email: string): boolean {
  return /@users\.noreply\.github\.com$/i.test(email.trim());
}

/**
 * Who commits for a GitHub account by default (PEN-399): its display name (else its login) and
 * its no-reply address, as the browser has since PEN-198.
 */
export function noReplyIdentity(account: GitHubAccount): { name: string; email: string } {
  return { name: account.name || account.login, email: noReplyEmail(account) };
}

/**
 * Whether a host's refusal is GitHub's GH007: the pusher's account keeps its email private, and
 * the commits carry it.
 */
export function isPrivateEmailRefusal(said: string | null | undefined): boolean {
  return !!said && /GH007|would publish a private email|email privacy restrictions/i.test(said);
}
