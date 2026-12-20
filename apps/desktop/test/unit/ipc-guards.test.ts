import { describe, expect, it } from 'vitest';
import { MENU_LIMITS, parseMenus } from '../../src/menu';
import { ClipboardGate, isAppFrame } from '../../src/security';

describe('what pages may ask of the main process (T29 review)', () => {
  const frame = (url: string) => ({ url });
  it('answers only the main frame of an app page', () => {
    const main = frame('app://penmoss/');
    expect(isAppFrame({ senderFrame: main, sender: { mainFrame: main } })).toBe(true);
    // A subframe, even one of the app's own pages, gets nothing.
    const sub = frame('app://penmoss/notes/x');
    expect(isAppFrame({ senderFrame: sub, sender: { mainFrame: main } })).toBe(false);
    // A main frame somewhere else (were it ever to navigate away) gets nothing.
    const away = frame('https://evil.example/');
    expect(isAppFrame({ senderFrame: away, sender: { mainFrame: away } })).toBe(false);
    expect(isAppFrame({ senderFrame: null, sender: { mainFrame: main } })).toBe(false);
  });

  it('writes the clipboard only just after a key press or click, or a menu command', () => {
    const gate = new ClipboardGate();
    expect(gate.allows({ gesture: false, now: 10_000 })).toBe(false);
    expect(gate.allows({ gesture: true, now: 10_000 })).toBe(true);
    gate.menuCommand(20_000);
    expect(gate.allows({ gesture: false, now: 20_500 })).toBe(true);
    expect(gate.allows({ gesture: false, now: 20_000 + ClipboardGate.MENU_MS + 1 })).toBe(false);
  });

  it('caps what a page may put in the menus', () => {
    const item = { id: 'note.new', title: 'New note', keys: ['Mod+N'] };
    expect(parseMenus([{ label: 'File', groups: [[item]] }])).toEqual([
      { label: 'File', groups: [[item]] },
    ]);
    const many = <T>(count: number, value: T) => Array.from({ length: count }, () => value);
    expect(parseMenus(many(MENU_LIMITS.menus + 1, { label: 'M', groups: [] }))).toBeNull();
    expect(
      parseMenus([{ label: 'File', groups: many(MENU_LIMITS.groups + 1, [item]) }]),
    ).toBeNull();
    expect(parseMenus([{ label: 'File', groups: [many(MENU_LIMITS.items + 1, item)] }])).toBeNull();
    expect(
      parseMenus(
        many(MENU_LIMITS.menus, { label: 'M', groups: many(MENU_LIMITS.groups, many(40, item)) }),
      ),
    ).toBeNull();
    expect(
      parseMenus([
        { label: 'File', groups: [[{ ...item, keys: many(MENU_LIMITS.keys + 1, 'Mod+N') }]] },
      ]),
    ).toBeNull();
    expect(parseMenus([{ label: 'File', groups: [[{ ...item, title: 7 }]] }])).toBeNull();
    // Greyed out is a boolean, and only false is kept.
    expect(parseMenus([{ label: 'File', groups: [[{ ...item, enabled: false }]] }])).toEqual([
      { label: 'File', groups: [[{ ...item, enabled: false }]] },
    ]);
    expect(parseMenus([{ label: 'File', groups: [[{ ...item, enabled: true }]] }])).toEqual([
      { label: 'File', groups: [[item]] },
    ]);
    expect(parseMenus([{ label: 'File', groups: [[{ ...item, enabled: 'no' }]] }])).toBeNull();
  });
});
