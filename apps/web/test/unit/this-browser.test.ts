// @vitest-environment happy-dom
/**
 * This browser at a relay's `/app` (PEN-202): a shared computer's tab keeps nothing past itself
 * (an IndexedDB in memory, sessionStorage for localStorage, the relay told as the tab goes), asks
 * before going with an edit on its way, and saves before Sign Out; an answered tab isn't asked
 * again on a reload.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSession } from '../../src/relay/app-bridge';

const SESSION: AppSession = {
  login: 'htxryan',
  csrf: 'c'.repeat(48),
  mode: null,
  relay: '',
  version: 'test',
  app: null,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  window.sessionStorage.clear();
});

describe('a shared computer', () => {
  it('keeps nothing in the browser’s own storage, and tells the relay as the tab goes', async () => {
    const realDb = globalThis.indexedDB;
    const realLocal = window.localStorage;
    const beacon = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
    const browser = await import('../../src/relay/this-browser');
    await browser.startIn(SESSION, 'shared');
    expect(globalThis.indexedDB).not.toBe(realDb);
    expect(window.localStorage).toBe(window.sessionStorage);
    window.localStorage.setItem('penmoss.test', '1');
    expect(realLocal.getItem('penmoss.test')).toBeNull();
    expect(browser.answeredMode(SESSION)).toBe('shared');
    window.dispatchEvent(new Event('pagehide'));
    expect(beacon).toHaveBeenCalledWith('/app/session/away', SESSION.csrf);
    Object.defineProperty(window, 'localStorage', { value: realLocal, configurable: true });
    Object.defineProperty(globalThis, 'indexedDB', { value: realDb, configurable: true });
  });

  it('asks before the tab goes only while an edit is on its way', async () => {
    const browser = await import('../../src/relay/this-browser');
    Object.defineProperty(navigator, 'sendBeacon', { value: () => true, configurable: true });
    const realLocal = window.localStorage;
    await browser.startIn(SESSION, 'shared');
    let pending = true;
    browser.guardLeaving(() => pending);
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(true);
    pending = false;
    expect(leave()).toBe(false);
    Object.defineProperty(window, 'localStorage', { value: realLocal, configurable: true });
  });
});

describe('the owner’s own computer', () => {
  it('keeps its storage, and is the relay’s answer next visit', async () => {
    const browser = await import('../../src/relay/this-browser');
    const realLocal = window.localStorage;
    await browser.startIn({ ...SESSION, mode: 'kept' }, 'kept');
    expect(window.localStorage).toBe(realLocal);
    expect(browser.answeredMode({ ...SESSION, mode: 'kept' })).toBe('kept');
    expect(browser.answeredMode(SESSION)).toBeNull();
    const id = browser.keptBrowserId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(browser.keptBrowserId()).toBe(id);
  });

  it('saves every window’s notebooks before signing out, then asks the relay', async () => {
    const browser = await import('../../src/relay/this-browser');
    await browser.startIn({ ...SESSION, mode: 'kept' }, 'kept');
    const order: string[] = [];
    browser.keepSaving(async (reason) => {
      order.push(`save ${reason}`);
      await Promise.resolve();
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      order.push(input as string);
      return Promise.resolve(Response.json({ ok: true }));
    });
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, assign },
      configurable: true,
    });
    await browser.signOut();
    expect(order).toEqual(['save close', '/app/sign-out']);
    expect(assign).toHaveBeenCalledWith('/');
  });
});
