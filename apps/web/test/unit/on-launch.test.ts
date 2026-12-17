// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  HOMEPAGE_KEY,
  homepagePref,
  launchStep,
  ON_LAUNCH_CHOICES,
  ON_LAUNCH_KEY,
  onLaunchPref,
  type LaunchFacts,
} from '../../src/shell/on-launch';

// PEN-372: what a launch opens, by On Launch's choice and what the notebooks know.

const HOME = '01J0000000000000000000000A';
const MADE = '01J0000000000000000000000B';

const facts = (over: Partial<LaunchFacts> = {}): LaunchFacts => ({
  homepage: null,
  launchNote: null,
  listed: () => true,
  blank: () => false,
  ...over,
});

describe('On Launch (PEN-372)', () => {
  it('Last Session and Today’s Note need nothing more', () => {
    expect(launchStep('restore', facts())).toEqual({ kind: 'restore' });
    expect(launchStep('today', facts())).toEqual({ kind: 'today' });
  });

  it('the Homepage opens once its notebook can tell; gone, or none, is Last Session', () => {
    expect(launchStep('homepage', facts())).toEqual({ kind: 'restore' });
    expect(launchStep('homepage', facts({ homepage: HOME, listed: () => null }))).toEqual({
      kind: 'wait',
    });
    expect(launchStep('homepage', facts({ homepage: HOME }))).toEqual({ kind: 'note', id: HOME });
    // In Trash, or in a notebook that isn't open.
    expect(launchStep('homepage', facts({ homepage: HOME, listed: () => false }))).toEqual({
      kind: 'restore',
    });
  });

  it('New Note opens the last launch’s note while it is still blank, else makes one', () => {
    expect(launchStep('new', facts())).toEqual({ kind: 'new' });
    expect(launchStep('new', facts({ launchNote: MADE, listed: () => null }))).toEqual({
      kind: 'wait',
    });
    expect(launchStep('new', facts({ launchNote: MADE, blank: () => true }))).toEqual({
      kind: 'note',
      id: MADE,
    });
    expect(launchStep('new', facts({ launchNote: MADE }))).toEqual({ kind: 'new' });
    expect(
      launchStep('new', facts({ launchNote: MADE, listed: () => false, blank: () => true })),
    ).toEqual({ kind: 'new' });
  });

  it('keeps the choice and the Homepage on this device, reading anything else as unset', () => {
    expect(ON_LAUNCH_CHOICES.map((choice) => choice.label)).toEqual([
      'Last Session',
      'Today’s Note',
      'Homepage',
      'New Note',
    ]);
    expect(onLaunchPref.read()).toBe('restore');
    onLaunchPref.write('homepage');
    expect(localStorage.getItem(ON_LAUNCH_KEY)).toBe('homepage');
    onLaunchPref.write('restore');
    expect(localStorage.getItem(ON_LAUNCH_KEY)).toBeNull();
    localStorage.setItem(ON_LAUNCH_KEY, 'somewhere');
    expect(onLaunchPref.read()).toBe('restore');

    homepagePref.write(HOME);
    expect(homepagePref.read()).toBe(HOME);
    localStorage.setItem(HOMEPAGE_KEY, 'not an id');
    expect(homepagePref.read()).toBeNull();
    homepagePref.write(null);
    expect(localStorage.getItem(HOMEPAGE_KEY)).toBeNull();
  });
});
