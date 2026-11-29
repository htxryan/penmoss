import { describe, expect, it } from 'vitest';
import { LOCAL_SETTINGS_KEY, LocalSettings } from '../../src/workspace/local-settings';
import { memoryStorage } from './support/memory-storage';

describe("this device's settings (A1626)", () => {
  it('takes its storage when first used, not when made, so a shared computer’s tab is the one it keeps (A1720)', () => {
    const browsers = memoryStorage({ [LOCAL_SETTINGS_KEY]: '{"theme.id":"solarized"}' });
    const tabs = memoryStorage({ [LOCAL_SETTINGS_KEY]: '{"theme.id":"nord"}' });
    // Made as its module loads, while the page's storage is still the browser's own.
    let storage = browsers;
    const local = new LocalSettings(() => storage as unknown as Storage);
    // The relay's start then gives the tab its own storage, before anything reads a setting.
    storage = tabs;
    expect(local.over({})).toEqual({ 'theme.id': 'nord' });
    local.set('theme.mode', 'dark');
    expect(JSON.parse(tabs.getItem(LOCAL_SETTINGS_KEY)!)).toEqual({
      'theme.id': 'nord',
      'theme.mode': 'dark',
    });
    expect(browsers.getItem(LOCAL_SETTINGS_KEY)).toBe('{"theme.id":"solarized"}');
  });
});
