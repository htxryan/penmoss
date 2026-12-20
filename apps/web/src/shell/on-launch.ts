/**
 * On Launch and the Homepage (PEN-372): what the main window shows when Penmoss starts, or its
 * window reopens, on this device. Last Session (the default) is the tabs as they were, or the
 * note opened last (A1496, A1624); Today's Note, the Homepage and New Note open in front of those
 * tabs, never instead of them. The Homepage is any note, base or page; one in Trash or in a
 * notebook that is not open falls back to Last Session. Both are this device's own, as the phone
 * and the Mac can want different starts.
 */
import { isUlid } from '@penmoss/core/ids';
import { devicePref } from '../device-pref';

export type OnLaunch = 'restore' | 'today' | 'homepage' | 'new';

export const ON_LAUNCH_KEY = 'penmoss.onLaunch';
export const HOMEPAGE_KEY = 'penmoss.homepage';
/** The note New Note made at the last launch: still blank, it opens again instead of another. */
const LAUNCH_NOTE_KEY = 'penmoss.onLaunch.note';

/** Settings' order and words; the same on the phone. */
export const ON_LAUNCH_CHOICES: ReadonlyArray<{
  readonly value: OnLaunch;
  readonly label: string;
}> = [
  { value: 'restore', label: 'Last Session' },
  { value: 'today', label: 'Today’s Note' },
  { value: 'homepage', label: 'Homepage' },
  { value: 'new', label: 'New Note' },
];

const isChoice = (value: string | null): value is OnLaunch =>
  ON_LAUNCH_CHOICES.some((choice) => choice.value === value);

export const onLaunchPref = devicePref<OnLaunch>(ON_LAUNCH_KEY, {
  parse: (stored) => (isChoice(stored) ? stored : 'restore'),
  serialise: (choice) => (choice === 'restore' ? null : choice),
  crossWindow: true,
});

const noteId = (stored: string | null): string | null =>
  stored !== null && isUlid(stored) ? stored : null;

export const homepagePref = devicePref<string | null>(HOMEPAGE_KEY, {
  parse: noteId,
  serialise: (id) => id,
  crossWindow: true,
});

export const launchNotePref = devicePref<string | null>(LAUNCH_NOTE_KEY, {
  parse: noteId,
  serialise: (id) => id,
});

/** What a launch does now: wait for the notebooks, or one step. */
export type LaunchStep =
  | { readonly kind: 'wait' }
  | { readonly kind: 'restore' }
  | { readonly kind: 'today' }
  | { readonly kind: 'new' }
  | { readonly kind: 'note'; readonly id: string };

export interface LaunchFacts {
  readonly homepage: string | null;
  /** The note made by New Note at the last launch. */
  readonly launchNote: string | null;
  /** Whether a note is in an open notebook and not in Trash; null while that can't be told. */
  readonly listed: (id: string) => boolean | null;
  /** Whether a listed note has no title and no text. */
  readonly blank: (id: string) => boolean;
}

/** The step a launch with `choice` takes, given what the notebooks know now. */
export function launchStep(choice: OnLaunch, facts: LaunchFacts): LaunchStep {
  switch (choice) {
    case 'restore':
      return { kind: 'restore' };
    case 'today':
      return { kind: 'today' };
    case 'homepage': {
      if (facts.homepage === null) return { kind: 'restore' };
      const listed = facts.listed(facts.homepage);
      if (listed === null) return { kind: 'wait' };
      return listed ? { kind: 'note', id: facts.homepage } : { kind: 'restore' };
    }
    case 'new': {
      if (facts.launchNote === null) return { kind: 'new' };
      const listed = facts.listed(facts.launchNote);
      if (listed === null) return { kind: 'wait' };
      return listed && facts.blank(facts.launchNote)
        ? { kind: 'note', id: facts.launchNote }
        : { kind: 'new' };
    }
  }
}
