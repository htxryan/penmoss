import { describe, expect, it, vi } from 'vitest';
import {
  checkSuggestions,
  editorContributions,
  iconTargets,
  parsePluginSettings,
  pluginClock,
  serviceSuggesters,
  settingValues,
} from '../src/services';
import { parseManifest, type Manifest } from '../src/manifest';

const manifestOf = (raw: Record<string, unknown>): Manifest => {
  const read = parseManifest({ author: 'Penmoss', description: 'A plugin.', ...raw });
  if (!read.ok) throw new Error(JSON.stringify(read.problems));
  return read.manifest;
};

const dates = manifestOf({
  id: 'app.penmoss.dates',
  name: 'Natural Language Dates',
  version: '1.0.0',
  api: 2,
  service: 'service.html',
  suggesters: [{ id: 'dates', title: 'Dates', trigger: '@' }],
  actions: [{ id: 'today', title: 'Insert Today’s Date', scope: 'selection' }],
  settings: [
    {
      id: 'format',
      title: 'Insert Dates As',
      type: 'select',
      options: [
        { id: 'link', title: 'Link to Journal' },
        { id: 'iso', title: 'ISO Date' },
      ],
      default: 'link',
    },
  ],
});

describe('plugin services (API 2)', () => {
  it('tells a plugin today and now in the notebook’s time zone', () => {
    const at = new Date('2026-12-18T03:30:00Z');
    expect(pluginClock('America/Chicago', at)).toEqual({
      today: '2026-12-17',
      now: '21:30',
      timeZone: 'America/Chicago',
    });
    expect(pluginClock('Asia/Tokyo', at)).toEqual({
      today: '2026-12-18',
      now: '12:30',
      timeZone: 'Asia/Tokyo',
    });
  });

  it('asks the service with what was typed and checks its answer', async () => {
    const request = vi.fn(() => Promise.resolve([{ title: 'Tomorrow', insert: '[[2026-12-18]]' }]));
    const [suggester] = serviceSuggesters([{ manifest: dates }], {
      request,
      asked: () => ({ today: '2026-12-17', now: '09:00', timeZone: 'UTC', settings: {} }),
    });
    expect(suggester).toMatchObject({
      key: 'app.penmoss.dates/dates',
      title: 'Dates',
      trigger: '@',
    });
    await expect(suggester!.suggest('tom')).resolves.toEqual([
      { title: 'Tomorrow', insert: '[[2026-12-18]]' },
    ]);
    expect(request).toHaveBeenCalledWith({ manifest: dates }, 'suggest:dates', {
      today: '2026-12-17',
      now: '09:00',
      timeZone: 'UTC',
      settings: {},
      query: 'tom',
    });

    request.mockResolvedValueOnce([{ title: 7 }] as never);
    await expect(suggester!.suggest('x')).rejects.toThrow(/shape Penmoss can’t use/);
  });

  it('drops a wrong answer whole, never half of it', () => {
    expect(checkSuggestions([{ title: 'A', insert: 'a' }, { title: '' }])).toBeNull();
    expect(checkSuggestions('nope')).toBeNull();
    expect(
      checkSuggestions(Array.from({ length: 20 }, () => ({ title: 'A', insert: 'a' }))),
    ).toHaveLength(12);
  });

  it('reads settings with their defaults, ignoring what the plugin no longer has', () => {
    const stored = parsePluginSettings('{"app.penmoss.dates":{"format":"iso","gone":true}}');
    expect(settingValues(dates.settings, stored['app.penmoss.dates'])).toEqual({ format: 'iso' });
    expect(settingValues(dates.settings, { format: 'weird' })).toEqual({ format: 'link' });
    expect(parsePluginSettings('not json')).toEqual({});
  });

  it('lists contributions only of plugins with a service, and icon targets of those on', () => {
    const plain = manifestOf({
      id: 'com.example.plain',
      name: 'Plain',
      version: '1.0.0',
      api: 1,
      commands: [{ id: 'about', title: 'About Plain' }],
    });
    expect(editorContributions([{ manifest: dates }, { manifest: plain }]).actions).toHaveLength(1);
    const icons = manifestOf({
      id: 'app.penmoss.icons',
      name: 'Icons',
      version: '1.0.0',
      api: 2,
      decorations: { icons: { on: ['note', 'tag'] } },
    });
    expect([...iconTargets([{ manifest: icons }])]).toEqual(['note', 'tag']);
    expect(iconTargets([{ manifest: plain }]).size).toBe(0);
  });
});
