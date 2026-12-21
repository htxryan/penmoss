import { describe, expect, it } from 'vitest';
import {
  afterCapture,
  defaultCaptureHotkey,
  HotkeyChangeGate,
  normaliseHotkey,
  registrationCertain,
} from '../../src/hotkey';
import { launchLog } from '../../src/launch-log';

describe('where focus goes when the capture window closes (T30, A904)', () => {
  it('hides the app only when it was in the background, or started on its own', () => {
    const base = {
      mac: true,
      focusedBefore: false,
      openedWhileStarting: false,
      startedOnItsOwn: false,
    };
    // The hotkey pressed in another app: back to that app.
    expect(afterCapture(base)).toBe('hide-app');
    // Pressed in a Penmoss window: back to it.
    expect(afterCapture({ ...base, focusedBefore: true })).toBe('focus-before');
    // Pressed while Ryan's own launch was starting: the main window he opened stays.
    expect(afterCapture({ ...base, openedWhileStarting: true })).toBe('focus-main');
    // A launch at login or in the background: hidden again, as before.
    expect(afterCapture({ ...base, openedWhileStarting: true, startedOnItsOwn: true })).toBe(
      'hide-app',
    );
    // Off a Mac there is no app to hide.
    expect(afterCapture({ ...base, mac: false })).toBe('nothing');
  });

  it('logs how each launch started, to check wasOpenedAtLogin on a Mac (A904)', () => {
    const at = new Date('2026-10-30T14:05:00Z');
    const first = launchLog('', { wasOpenedAtLogin: true, openAtLogin: true }, at);
    expect(first).toBe(
      '2026-10-30T14:05:00.000Z launch: wasOpenedAtLogin=true openAtLogin=true (A904)\n',
    );
    // Each launch adds a line; only the last 20 are kept.
    let log = first;
    for (let n = 0; n < 25; n += 1) log = launchLog(log, { wasOpenedAtLogin: false }, at);
    const lines = log.trimEnd().split('\n');
    expect(lines).toHaveLength(20);
    expect(lines.at(-1)).toBe('2026-10-30T14:05:00.000Z launch: wasOpenedAtLogin=false (A904)');
  });
});

describe('the capture hotkey (T30)', () => {
  it('defaults to ⌃⌥⌘N on a Mac, and to a combination A90 allows elsewhere', () => {
    expect(defaultCaptureHotkey('darwin')).toBe('Control+Alt+Command+N');
    // Ctrl+Alt with a letter is AltGr off a Mac (A90), so the test default is Ctrl+Shift+Space.
    expect(defaultCaptureHotkey('linux')).toBe('Control+Shift+Space');
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      expect(normaliseHotkey(defaultCaptureHotkey(platform), platform)).not.toHaveProperty('error');
    }
  });

  it('normalises what Ryan types, and refuses hotkeys that would take typing', () => {
    expect(normaliseHotkey('cmd+option+ctrl+n', 'darwin')).toEqual({
      accelerator: 'Command+Control+Alt+N',
    });
    expect(normaliseHotkey(' Control + Shift + Space ', 'linux')).toEqual({
      accelerator: 'Control+Shift+Space',
    });
    for (const bad of [
      'N',
      'Shift+N',
      'Alt+Shift+N',
      'Command+N+X',
      'Hyper+N',
      'Control+Shift+Ä',
      '',
    ]) {
      expect(normaliseHotkey(bad, 'darwin')).toHaveProperty('error');
    }
  });

  it('applies A90 too: never the clipboard, undo, find or text-editing keys, nor AltGr', () => {
    // A system-wide hotkey would take these from every app, not only Penmoss.
    for (const reserved of ['Command+Shift+Z', 'CommandOrControl+Shift+Z']) {
      expect(normaliseHotkey(reserved, 'darwin')).toMatchObject({ error: /keeps/ });
    }
    expect(normaliseHotkey('Control+Shift+Z', 'linux')).toMatchObject({ error: /keeps/ });
    // Ctrl+Alt+letter is AltGr on Windows-style layouts (Polish ń is AltGr+N).
    expect(normaliseHotkey('Control+Alt+N', 'linux')).toMatchObject({ error: /AltGr/ });
    expect(normaliseHotkey('Control+Alt+Shift+N', 'win32')).toMatchObject({ error: /AltGr/ });
    // ⌥ with ⌃ or ⌘ is fine on a Mac; function keys are fine anywhere.
    expect(normaliseHotkey('Control+Alt+N', 'darwin')).toEqual({ accelerator: 'Control+Alt+N' });
    expect(normaliseHotkey('Control+Alt+F7', 'linux')).toEqual({ accelerator: 'Control+Alt+F7' });
  });

  it('takes a change only from the Settings page, after a key press or click, a few a minute', () => {
    const gate = new HotkeyChangeGate();
    const settings = 'app://penmoss/settings/shortcuts';
    expect(gate.check({ url: 'app://penmoss/notes/x', gesture: true, now: 0 })).toMatch(/Settings/);
    expect(gate.check({ url: settings, gesture: false, now: 0 })).toMatch(/Settings/);
    expect(gate.check({ url: 'https://evil.example/settings', gesture: true, now: 0 })).toMatch(
      /Settings/,
    );
    for (let i = 0; i < HotkeyChangeGate.PER_MINUTE; i++) {
      expect(gate.check({ url: settings, gesture: true, now: i * 1000 })).toBeNull();
    }
    expect(gate.check({ url: settings, gesture: true, now: 30_000 })).toMatch(/Too many/);
    expect(gate.check({ url: settings, gesture: true, now: 61_000 })).toBeNull();
  });

  it('can be sure a registration holds only off a Mac', () => {
    // On macOS another app (or the system) can hold the keys although register() succeeds.
    expect(registrationCertain('darwin')).toBe(false);
    expect(registrationCertain('linux')).toBe(true);
  });
});
