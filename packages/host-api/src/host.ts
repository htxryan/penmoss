/**
 * Host descriptors (A1711): every host (Mac app, browser at a relay's `/app`, browser extension,
 * or standalone web) declares its kind, device words and capabilities once on its bridge
 * (`PenmossDesktop.host`). UI code asks for capabilities or words instead of branching on the
 * host's platform name.
 */

type HostKind = 'mac' | 'relay' | 'extension' | 'web';

/** Copy that names where Penmoss runs and where its notebooks and sign-ins live (A1701). */
export interface HostWords {
  /** Where an added notebook is: "this Mac", "this relay", "this extension". */
  readonly here: string;
  /** Where an added notebook is, in a title: "This Mac", "This Relay", "This Extension". */
  readonly hereTitle: string;
  /** The device a local-only setting is kept on, in a sentence: "this Mac", "this browser", "this device". */
  readonly device: string;
  /** The Settings nav group heading for device-local pages: "This Mac" or "This Browser". */
  readonly deviceGroupLabel: string;
  /** Possessive device label (e.g. Time Zone picker): "This Mac’s" or "This Device’s". */
  readonly devicePossessive: string;
  /** Platform copy variant for Usage Analytics strings. */
  readonly analyticsPlatform: 'mac' | 'browser';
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
  /** Under Remove from This Mac…: what removing does. */
  readonly removes: string;
  /** Where the notebook's copy is kept in the page's storage, in a sentence's start. */
  readonly storageLost: string;
  readonly storageKept: string;
  readonly storageMay: string;
  /** The copies in other windows (the Mac's) or tabs (a browser's). */
  readonly windows: string;
}

/** What this host offers, without asking which platform it is. */
interface HostCapabilities {
  /** Send Feedback is available and uses the primary GitHub account. */
  readonly feedback: boolean;
  /** Local log file and bug-report log attachment exist on this host. */
  readonly localLogs: boolean;
  /** AI Descriptions settings and per-note section are available. */
  readonly aiDescriptions: boolean;
  /** Local git identity & per-notebook Git tab exist on this host. */
  readonly localGitConfig: boolean;
  /** Settings → This Browser page (relay kept/shared session management). */
  readonly thisBrowserSettings: boolean;
  /** Open in App button in the relay browser UI. */
  readonly openInApp: boolean;
  /** Open in Browser link to a notebook's configured relay URL. */
  readonly openInBrowser: boolean;
  /** Browser extension pages (popup, side panel, options, note view). */
  readonly extensionPages: boolean;
}

export interface HostDescriptor {
  readonly kind: HostKind;
  readonly words: HostWords;
  readonly capabilities: HostCapabilities;
}

const MAC_WORDS: HostWords = {
  here: 'this Mac',
  hereTitle: 'This Mac',
  device: 'this Mac',
  deviceGroupLabel: 'This Mac',
  devicePossessive: 'This Mac’s',
  analyticsPlatform: 'mac',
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
  removes: 'Removes this Mac’s copy, after Touch ID. The repository keeps everything pushed.',
  storageLost:
    'This Mac’s storage for the notebook was cleared since it last synced here (macOS or the app’s data was cleared). The notes were fetched again from git; changes not pushed before then could not be kept.',
  storageKept:
    'This Mac’s engine storage for the notebook was cleared since it last synced here; the windows’ copies were still here and were taken in again, so nothing was lost.',
  storageMay: 'The Mac may clear this notebook’s storage when space runs low; push often.',
  windows: 'this Mac’s windows',
};

const RELAY_WORDS: HostWords = {
  here: 'this relay',
  hereTitle: 'This Relay',
  device: 'this browser',
  deviceGroupLabel: 'This Browser',
  devicePossessive: 'This Device’s',
  analyticsPlatform: 'browser',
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
  removes:
    'Removes it from this relay, for Claude too, and this browser’s copy. The repository keeps everything pushed.',
  storageLost:
    'This browser’s storage for the notebook was cleared since it last synced here (its site data was cleared). The notes were fetched again from GitHub; changes not pushed before then could not be kept.',
  storageKept:
    'This browser’s engine storage for the notebook was cleared since it last synced here; the tabs’ copies were still here and were taken in again, so nothing was lost.',
  storageMay: 'The browser may clear this notebook’s storage when space runs low; push often.',
  windows: 'this browser’s tabs',
};

const EXTENSION_WORDS: HostWords = {
  ...RELAY_WORDS,
  here: 'this extension',
  hereTitle: 'This Extension',
};

const WEB_WORDS: HostWords = {
  ...MAC_WORDS,
  device: 'this device',
  devicePossessive: 'This Device’s',
};

export const MAC_HOST: HostDescriptor = {
  kind: 'mac',
  words: MAC_WORDS,
  capabilities: {
    feedback: true,
    localLogs: true,
    aiDescriptions: true,
    localGitConfig: true,
    thisBrowserSettings: false,
    openInApp: false,
    openInBrowser: true,
    extensionPages: false,
  },
};

export const RELAY_HOST: HostDescriptor = {
  kind: 'relay',
  words: RELAY_WORDS,
  capabilities: {
    feedback: false,
    localLogs: false,
    aiDescriptions: false,
    localGitConfig: false,
    thisBrowserSettings: true,
    openInApp: true,
    openInBrowser: false,
    extensionPages: false,
  },
};

export const EXTENSION_HOST: HostDescriptor = {
  kind: 'extension',
  words: EXTENSION_WORDS,
  capabilities: {
    feedback: false,
    localLogs: false,
    aiDescriptions: false,
    localGitConfig: false,
    thisBrowserSettings: false,
    openInApp: false,
    openInBrowser: true,
    extensionPages: true,
  },
};

export const WEB_HOST: HostDescriptor = {
  kind: 'web',
  words: WEB_WORDS,
  capabilities: {
    feedback: true,
    localLogs: true,
    aiDescriptions: true,
    localGitConfig: true,
    thisBrowserSettings: false,
    openInApp: false,
    openInBrowser: true,
    extensionPages: false,
  },
};
