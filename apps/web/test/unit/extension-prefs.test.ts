// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { emptyExtensionBackend, type ExtensionBackend } from '../../src/extension/backend';
import {
  openNoteInPreferredHost,
  readJournalNewTab,
  readOpenNotesIn,
  readPanelPrefs,
  saveDesignatedNote,
  saveJournalNewTab,
  saveOpenNotesIn,
  savePanelTab,
} from '../../src/extension/prefs';

function makeBackend(overrides: Partial<ExtensionBackend> = {}): ExtensionBackend {
  return {
    ...emptyExtensionBackend('0.9.0'),
    ...overrides,
  };
}

describe('extension preferences and Open Notes In routing (PEN-257 T4)', () => {
  it('persists Open Notes In and panel switcher state in storage', async () => {
    localStorage.clear();
    expect(await readOpenNotesIn()).toBe('mac-if-running');

    await saveOpenNotesIn('browser-app');
    expect(await readOpenNotesIn()).toBe('browser-app');

    await saveOpenNotesIn('extension-page');
    expect(await readOpenNotesIn()).toBe('extension-page');

    expect(await readPanelPrefs()).toEqual({ tab: 'today', designated: null });

    await saveDesignatedNote({ noteId: 'NOTE-1', sourceId: 'nb-1' });
    await savePanelTab('note');
    expect(await readPanelPrefs()).toEqual({
      tab: 'note',
      designated: { noteId: 'NOTE-1', sourceId: 'nb-1' },
    });

    expect(await readJournalNewTab()).toBe(false);
    await saveJournalNewTab(true);
    expect(await readJournalNewTab()).toBe(true);
    await saveJournalNewTab(false);
    expect(await readJournalNewTab()).toBe(false);
  });

  it('routes Open in Penmoss to Mac App when mac-if-running and Mac app is running', async () => {
    const openInMac = vi.fn().mockResolvedValue(true);
    const openUrl = vi.fn();
    const backend = makeBackend({
      kind: 'mac',
      macAppRunning: true,
      relayUrl: 'https://relay.example.com',
      openInMac,
    });

    const result = await openNoteInPreferredHost({
      noteId: '01TESTNOTE',
      sourceId: 'nb-1',
      backend,
      preference: 'mac-if-running',
      openUrl,
    });

    expect(result).toEqual({ destination: 'mac', target: 'penmoss://note/01TESTNOTE' });
    expect(openInMac).toHaveBeenCalledWith('penmoss://note/01TESTNOTE');
    expect(openUrl).not.toHaveBeenCalled();
  });

  it('falls back from mac-if-running to Browser App when Mac app is not running and relay is signed in', async () => {
    const openInMac = vi.fn().mockResolvedValue(false);
    const openUrl = vi.fn();
    const backend = makeBackend({
      kind: 'mac',
      macAppRunning: false,
      relayUrl: 'https://relay.example.com/',
      openInMac,
    });

    const result = await openNoteInPreferredHost({
      noteId: '01TESTNOTE',
      sourceId: 'nb-1',
      backend,
      preference: 'mac-if-running',
      openUrl,
    });

    expect(result).toEqual({
      destination: 'browser-app',
      target: 'https://relay.example.com/app/notes/01TESTNOTE',
    });
    expect(openUrl).toHaveBeenCalledWith('https://relay.example.com/app/notes/01TESTNOTE');
  });

  it('opens relay Browser App directly when preference is browser-app', async () => {
    const openInMac = vi.fn().mockResolvedValue(true);
    const openUrl = vi.fn();
    const backend = makeBackend({
      kind: 'mac',
      macAppRunning: true,
      relayUrl: 'https://relay.example.com',
      openInMac,
    });

    const result = await openNoteInPreferredHost({
      noteId: '01TESTNOTE',
      backend,
      preference: 'browser-app',
      openUrl,
    });

    expect(result).toEqual({
      destination: 'browser-app',
      target: 'https://relay.example.com/app/notes/01TESTNOTE',
    });
    expect(openInMac).not.toHaveBeenCalled();
    expect(openUrl).toHaveBeenCalledWith('https://relay.example.com/app/notes/01TESTNOTE');
  });

  it('opens full-tab extension note.html when preference is extension-page', async () => {
    const openInMac = vi.fn().mockResolvedValue(true);
    const openUrl = vi.fn();
    const backend = makeBackend({
      kind: 'mac',
      macAppRunning: true,
      relayUrl: 'https://relay.example.com',
      openInMac,
    });

    const result = await openNoteInPreferredHost({
      noteId: '01TESTNOTE',
      sourceId: 'nb-1',
      backend,
      preference: 'extension-page',
      openUrl,
    });

    expect(result.destination).toBe('extension-page');
    expect(result.target).toContain('note.html?note=01TESTNOTE&source=nb-1');
    expect(openInMac).not.toHaveBeenCalled();
    expect(openUrl).toHaveBeenCalledWith(result.target);
  });
});
