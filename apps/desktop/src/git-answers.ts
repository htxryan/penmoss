/** What git notebooks answer the page (A824): a value, or a refusal it shows as it is. */
import type { GitAnswer, GitRefusal } from '@penmoss/host-api';

export type { GitAnswer, GitRefusal };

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
