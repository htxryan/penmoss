/** What git notebooks answer the page (A824): a value, or a refusal it shows as it is. */
/** A refusal the page shows as it is. */
export interface GitRefusal {
  readonly code: string;
  readonly message: string;
  readonly hostMessage?: string;
}

export type GitAnswer<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: GitRefusal };

export interface OwnerCheck {
  /** Asks the Mac's owner (Touch ID, or the password) with these words (main's own). */
  (
    words: string,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
}

export const refuse = (code: string, message: string, hostMessage?: string): GitRefusal => ({
  code,
  message,
  ...(hostMessage ? { hostMessage } : {}),
});
