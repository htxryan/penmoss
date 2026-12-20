import { describe, expect, it } from 'vitest';
import { EXCALIDRAW_ID, KIND_ICONS, PAGES_ID, SHIPPED } from '@penmoss/plugins';
import { ICON_NAMES } from '@penmoss/ui/icons';
import { BEGAN_OFF_KEY, PluginService, pluginStateKey } from '../../src/plugins/host/service';
import { kindIcon } from '../../src/plugins/host/use-plugins';

function memory(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

const timeline = JSON.stringify({
  id: 'com.example.timeline',
  name: 'Timeline',
  version: '0.1.0',
  api: 1,
  description: 'Timelines.',
  author: 'Example',
  kinds: [
    {
      id: 'timeline',
      name: 'Timeline',
      icon: 'graph',
      storage: 'files',
      extension: 'timeline',
      viewer: 'v.html',
    },
  ],
});

const FEATURE_PLUGINS = [
  'app.penmoss.mermaid',
  'app.penmoss.token-count',
  'app.penmoss.line-symbols',
  'app.penmoss.dad-jokes',
  'app.penmoss.hover-previews',
  'app.penmoss.workspaces',
  'app.penmoss.homepage',
  'app.penmoss.footnotes-tab',
  'app.penmoss.note-keys',
];

describe('the plugin service', () => {
  it('keeps Pages, Excalidraw and the app’s own features on in the notebooks it had when plugins began off, once', () => {
    const storage = memory();
    const service = new PluginService({ storage: () => storage });
    service.turnOff('NB2', PAGES_ID);
    service.keepOnceOnIn(['NB1', 'NB2']);
    const on = (id: string) =>
      service
        .registryFor(id)
        .on()
        .map((plugin) => plugin.id);
    // The app's own features that became plugins (PEN-389), as they were.
    const features = SHIPPED.map((m) => m.id).filter((id) => FEATURE_PLUGINS.includes(id));
    expect(features).toHaveLength(9);
    expect(on('NB1')).toEqual([PAGES_ID, EXCALIDRAW_ID, ...features]);
    // One turned off stays off.
    expect(on('NB2')).toEqual([EXCALIDRAW_ID, ...features]);
    expect(storage.getItem(BEGAN_OFF_KEY)).toBe('1');
    // A notebook added since starts with every plugin off.
    service.keepOnceOnIn(['NB1', 'NB2', 'NB3']);
    expect(on('NB3')).toEqual([]);
  });

  it('turns Dad Jokes off once where the person had turned jokes off (PEN-389)', () => {
    const storage = memory();
    const service = new PluginService({ storage: () => storage });
    service.keepOnceOnIn(['NB1']);
    service.keepJokesOff('NB1', { 'home.dadJokes': false });
    expect(service.registryFor('NB1').get('app.penmoss.dad-jokes')?.status).toBe('off');
    // Once: turned on again afterwards, it stays on.
    service.turnOn('NB1', service.registryFor('NB1').get('app.penmoss.dad-jokes')!.manifest);
    service.keepJokesOff('NB1', { 'home.dadJokes': false });
    expect(service.registryFor('NB1').get('app.penmoss.dad-jokes')?.status).toBe('on');
    // Jokes left on: nothing changes.
    const otherStorage = memory();
    const other = new PluginService({ storage: () => otherStorage });
    other.keepOnceOnIn(['NB1']);
    other.keepJokesOff('NB1', {});
    expect(other.registryFor('NB1').get('app.penmoss.dad-jokes')?.status).toBe('on');
  });

  it('keeps each notebook’s plugins on or off on this device alone', () => {
    const storage = memory();
    const service = new PluginService({ storage: () => storage });
    let changes = 0;
    service.subscribe(() => changes++);
    service.setNotebookPlugins('NB1', [{ folder: 'timeline', manifest: timeline }]);
    const one = service.registryFor('NB1');
    expect(service.registryFor('NB1')).toBe(one);
    expect(one.get('com.example.timeline')?.status).toBe('off');
    service.turnOn('NB1', one.get('com.example.timeline')!.manifest);
    service.turnOff('NB1', PAGES_ID);
    expect(service.registryFor('NB1').get('com.example.timeline')?.status).toBe('on');
    expect(JSON.parse(storage.getItem(pluginStateKey('NB1'))!)).toMatchObject({
      [PAGES_ID]: { on: false },
    });

    // Another notebook has its own.
    expect(service.registryFor('NB2').get(PAGES_ID)?.status).toBe('off');
    expect(service.registryFor('NB2').get('com.example.timeline')).toBeUndefined();
    // A second window reads what the first stored.
    const other = new PluginService({ storage: () => storage });
    expect(other.registryFor('NB1').get('com.example.timeline')?.status).toBe('on');
    service.forget('NB1', 'com.example.timeline');
    service.setNotebookPlugins('NB1', []);
    expect(service.registryFor('NB1').plugins.map((p) => p.id)).toEqual(SHIPPED.map((m) => m.id));
    expect(changes).toBe(5);
    // Nothing changed: no change.
    service.setNotebookPlugins('NB1', []);
    expect(changes).toBe(5);
  });

  it('shows each kind with one of the app’s icons', () => {
    for (const icon of KIND_ICONS) expect(ICON_NAMES).toContain(icon);
    const registry = new PluginService({ storage: () => memory() }).registryFor(null);
    expect(kindIcon('app.penmoss.pages/page', registry)).toBe('page');
    expect(kindIcon('base', registry)).toBe('base');
    expect(kindIcon(undefined, registry)).toBe('file');
    expect(kindIcon('com.gone/thing', registry)).toBe('file');
    expect(SHIPPED.map((m) => m.id)).toEqual([
      PAGES_ID,
      'app.penmoss.excalidraw',
      'app.penmoss.maps',
      'app.penmoss.dates',
      'app.penmoss.icons',
      'app.penmoss.tables',
      'app.penmoss.outliner',
      'app.penmoss.templater',
      // The app's own features a person may turn off (PEN-389).
      'app.penmoss.mermaid',
      'app.penmoss.token-count',
      'app.penmoss.line-symbols',
      'app.penmoss.dad-jokes',
      'app.penmoss.hover-previews',
      'app.penmoss.workspaces',
      'app.penmoss.homepage',
      'app.penmoss.footnotes-tab',
      'app.penmoss.note-keys',
    ]);
  });
});
