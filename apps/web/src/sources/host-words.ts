/**
 * The words in Add Notebook that name where it runs (A1701): the Mac app, or a Penmoss relay,
 * which shows the app's own Add Notebook flow unchanged (`apps/web/src/relay`). Only these differ,
 * as "this Mac" and "this phone" do between the apps (ux-conventions, Every platform the same).
 */
export interface HostWords {
  /** Where an added notebook is: "this Mac". */
  readonly here: string;
  /** The sign-in found without asking, on the switcher's button. */
  readonly foundSignInTitle: string;
  /** The same, as a line under an account. */
  readonly foundSignInLine: string;
  /** Above Pick Repository's list when that sign-in read it. */
  readonly signedInThrough: string;
  readonly lookingForSignIn: string;
  /** Paste a URL, as a way to pick a repository. */
  readonly urlLine: string;
  readonly urlHint: string;
  readonly urlChecking: string;
  /** Where Penmoss's GitHub accounts are kept. */
  readonly accountsKept: string;
  readonly accountsCantKeep: string;
  /** An account other than the first, on the accounts' rows. */
  readonly otherAccount: string;
  /** Send Feedback files with the first account (the Mac's); a relay sends none. */
  readonly feedback: boolean;
  /** Where an added notebook is, in a title: "This Mac". */
  readonly hereTitle: string;
  /** Under Remove from This Mac…: what removing does. */
  readonly removes: string;
  /** Where the notebook's copy is kept in the page's storage, in a sentence's start. */
  readonly storageLost: string;
  readonly storageKept: string;
  readonly storageMay: string;
  /** The copies in other windows (the Mac's) or tabs (a browser's). */
  readonly windows: string;
}

export const MAC_WORDS: HostWords = {
  here: 'this Mac',
  foundSignInTitle: 'This Mac’s Git Sign-In',
  foundSignInLine: 'This Mac’s git sign-in',
  signedInThrough: 'Signed in through this Mac’s git',
  lookingForSignIn: 'Looking for this Mac’s GitHub sign-in…',
  urlLine: 'Anywhere this Mac’s git can push to',
  urlHint: 'SSH or HTTPS, anywhere this Mac’s git can push to.',
  urlChecking: 'Asking git about the repository…',
  accountsKept: 'kept in this Mac’s Keychain',
  accountsCantKeep: 'This Mac’s Keychain is not available, so no sign-in can be kept.',
  otherAccount: 'Signed in on this Mac',
  feedback: true,
  hereTitle: 'This Mac',
  removes: 'Removes this Mac’s copy, after Touch ID. The repository keeps everything pushed.',
  storageLost:
    'This Mac’s storage for the notebook was cleared since it last synced here (macOS or the app’s data was cleared). The notes were fetched again from git; changes not pushed before then could not be kept.',
  storageKept:
    'This Mac’s engine storage for the notebook was cleared since it last synced here; the windows’ copies were still here and were taken in again, so nothing was lost.',
  storageMay: 'The Mac may clear this notebook’s storage when space runs low; push often.',
  windows: 'this Mac’s windows',
};

export const RELAY_WORDS: HostWords = {
  here: 'this relay',
  foundSignInTitle: 'This Relay’s GitHub App',
  foundSignInLine: 'This relay’s GitHub App',
  signedInThrough: 'Signed in through this relay’s GitHub App',
  lookingForSignIn: 'Looking for this relay’s GitHub App…',
  urlLine: 'Any GitHub repository this relay can reach',
  urlHint: 'A GitHub repository this relay’s App is installed on, or an account here can push to.',
  urlChecking: 'Asking GitHub about the repository…',
  accountsKept: 'kept by this relay',
  accountsCantKeep: 'This relay can’t keep a sign-in.',
  otherAccount: 'Kept by this relay',
  feedback: false,
  hereTitle: 'This Relay',
  removes:
    'Removes it from this relay, for Claude too, and this browser’s copy. The repository keeps everything pushed.',
  storageLost:
    'This browser’s storage for the notebook was cleared since it last synced here (its site data was cleared). The notes were fetched again from GitHub; changes not pushed before then could not be kept.',
  storageKept:
    'This browser’s engine storage for the notebook was cleared since it last synced here; the tabs’ copies were still here and were taken in again, so nothing was lost.',
  storageMay: 'The browser may clear this notebook’s storage when space runs low; push often.',
  windows: 'this browser’s tabs',
};

/** Browser extension host words (PEN-254, A1899). */
export const EXTENSION_WORDS: HostWords = {
  ...RELAY_WORDS,
  here: 'this extension',
  hereTitle: 'This Extension',
};

let words = MAC_WORDS;

export const hostWords = (): HostWords => words;

/** Once, before anything renders: the relay's page says it is a relay. */
export function setHostWords(next: HostWords): void {
  words = next;
}

/** Pick Folder's line when the one notebook a repository holds is already here (A1623). */
export const alreadyHereLead = (name: string) =>
  `${name} is already on ${hostWords().here}. Pick a folder for a new notebook.`;
