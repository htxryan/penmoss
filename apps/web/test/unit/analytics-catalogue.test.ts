/**
 * PEN-137 ac15: every command of the registry and every screen kind the router's routes map to is
 * in the catalogue, so none is dropped, and every click in it is a dotted id. What the source
 * writes (`data-event` ids, dialogs, settings) is `scripts/analytics-names.mjs`'s, in `task lint`.
 */
import { CLICK_NAMES, COMMAND_NAMES, EVENT_ID_PATTERN, SCREEN_NAMES } from '@penmoss/analytics';
import { describe, expect, it } from 'vitest';
import { screenKindOf } from '../../src/analytics/track';
import { COMMANDS } from '../../src/commands/definitions';
import { SETTINGS_SECTIONS, type Route } from '../../src/router';

describe('the analytics catalogue knows every name the page records (PEN-137)', () => {
  it('every command of the registry', () => {
    const missing = COMMANDS.map((command) => command.id).filter(
      (id) => !COMMAND_NAMES.includes(id),
    );
    expect(missing).toEqual([]);
  });

  it('every click as a dotted id', () => {
    expect(CLICK_NAMES.filter((name) => !EVENT_ID_PATTERN.test(name))).toEqual([]);
  });

  it('every screen kind a route maps to, each section its own', () => {
    const id = '01J00000000000000000000000';
    const routes: Route[] = [
      { name: 'home' },
      { name: 'note', id },
      { name: 'window', id },
      { name: 'graph' },
      { name: 'trash' },
      { name: 'tags' },
      { name: 'tasks' },
      ...SETTINGS_SECTIONS.map((section): Route => ({ name: 'settings', section })),
      { name: 'settings', section: 'git-notebooks', item: id },
      { name: 'settings', section: 'agents', item: id },
    ];
    for (const route of routes) {
      const kind = screenKindOf(route);
      expect(kind, JSON.stringify(route)).not.toBeNull();
      expect(SCREEN_NAMES, JSON.stringify(route)).toContain(kind);
      if (route.name === 'settings') expect(kind).not.toBe('settings');
    }
  });
});
