/**
 * One copy of the device settings for every Mac and phone (A1741): the keyboard shortcuts the
 * Macs (`desktop`) and the phones (`mobile`) kept apart before (A1605) show over the device map,
 * the Macs' winning, until a shortcut is changed again, which clears them.
 */
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import {
  DEVICE_MAP,
  deviceSettings,
  mergedSettings,
  readSettings,
  setSetting,
  writeSetting,
} from '../src/workspace';

function sync(a: Y.Doc, b: Y.Doc) {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

describe('shortcut settings (A1741)', () => {
  it('reads the old copies over the device map, the Macs’ winning', () => {
    const doc = new Y.Doc();
    setSetting(doc, DEVICE_MAP, 'keys.app.search', ['Mod+F']);
    setSetting(doc, 'mobile', 'keys.app.search', ['Mod+J']);
    setSetting(doc, 'desktop', 'keys.app.search', ['Mod+K']);
    setSetting(doc, 'mobile', 'keys.app.quickOpen', ['Mod+P']);
    setSetting(doc, 'desktop', 'keys.note.new', null);
    setSetting(doc, DEVICE_MAP, 'keys.note.new', ['Alt+M']);
    expect(deviceSettings(doc)).toEqual({
      'keys.app.search': ['Mod+K'],
      'keys.app.quickOpen': ['Mod+P'],
    });
  });

  it('reads nothing else from the old copies', () => {
    const doc = new Y.Doc();
    setSetting(doc, DEVICE_MAP, 'theme.id', 'nord');
    setSetting(doc, 'desktop', 'theme.id', 'paper');
    setSetting(doc, 'mobile', 'sidebar.hiddenSections', ['tags']);
    expect(mergedSettings(doc)).toEqual({ 'theme.id': 'nord' });
  });

  it('writes a shortcut once, for every device, and clears its old copies', () => {
    const mac = new Y.Doc();
    const phone = new Y.Doc();
    setSetting(mac, 'desktop', 'keys.app.search', ['Mod+K']);
    setSetting(mac, 'mobile', 'keys.app.search', ['Mod+J']);
    setSetting(mac, 'mobile', 'keys.app.quickOpen', ['Mod+P']);
    sync(mac, phone);
    writeSetting(phone, 'keys.app.search', ['Mod+L']);
    sync(mac, phone);
    for (const doc of [mac, phone]) {
      expect(deviceSettings(doc)['keys.app.search']).toEqual(['Mod+L']);
      expect(readSettings(doc, 'desktop')).toEqual({});
      expect(readSettings(doc, 'mobile')).toEqual({ 'keys.app.quickOpen': ['Mod+P'] });
    }
    writeSetting(mac, 'keys.app.search', undefined);
    expect(deviceSettings(mac)).not.toHaveProperty('keys.app.search');
  });

  it('keeps the notebook’s own settings out of the device map', () => {
    const doc = new Y.Doc();
    writeSetting(doc, 'timeZone', 'Asia/Tokyo');
    writeSetting(doc, 'quickAccess.notes', ['01A']);
    expect(readSettings(doc, 'notebook')).toEqual({ timeZone: 'Asia/Tokyo' });
    expect(deviceSettings(doc)).toEqual({ 'quickAccess.notes': ['01A'] });
    expect(mergedSettings(doc)).toEqual({ timeZone: 'Asia/Tokyo', 'quickAccess.notes': ['01A'] });
  });
});
