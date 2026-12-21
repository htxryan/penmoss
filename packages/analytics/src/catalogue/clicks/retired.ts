/**
 * Click ids no control writes any more, and the catalogue tests fail if a source does; they stay
 * in CLICK_NAMES because the catalogue only grows (events already recorded under them stay
 * valid, and older builds still send them).
 * - A shared fallback that many controls recorded under, which said nothing about which control
 *   was used (PEN-175). `firstrun.continue`, `firstrun.back` and `firstrun.cancel` are not here:
 *   each first-run step's own event already says which step it was.
 * - The Time Machine's controls, removed with it (PEN-190).
 */
export const RETIRED_CLICK_NAMES: readonly string[] = [
  'menu.item',
  'menu.open',
  'settings.switch',
  'sidebar.section.toggle',
  'toast.dismiss',
  'firstrun.action',
  'firstrun.link',
  'firstrun.option',
  'time-machine.change.hide',
  'time-machine.change.open-note',
  'time-machine.change.show',
  'time-machine.earlier',
  'time-machine.later',
  'time-machine.note',
  'time-machine.open-note',
  'time-machine.restore-note',
  'time-machine.restore-version',
  'time-machine.tab.changes',
  'time-machine.tab.then',
  'time-machine.week-link',
  'time-machine.week.next',
  'time-machine.week.previous',
  'time-machine.week.this',
  'tree.more.time-machine',
  'time-machine.notebook',
  'time-machine.scrub',
  // Settings → Appearance → Dad Jokes, replaced by the Dad Jokes plugin's switch (PEN-389).
  'settings.dad-jokes',
];
