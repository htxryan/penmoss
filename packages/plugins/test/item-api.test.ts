import { writeItemText } from '@penmoss/model/item';
import { setTitle } from '@penmoss/model/note';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { itemApi } from '../src/frame/item-api';

function setUp() {
  const doc = new Y.Doc();
  writeItemText(doc, 'index.html', '<p>Hi</p>');
  const links: string[] = [];
  const api = itemApi(doc, {
    toast: () => {},
    openNote: () => {},
    openLink: (url) => links.push(url),
  });
  const events: [string, unknown][] = [];
  api.started({ emit: (event, data) => events.push([event, data]), close: () => {} });
  return { doc, api, events, links };
}

describe('the item API (A1820)', () => {
  it('never hands a frame the item’s Yjs, nor takes one from it', () => {
    const { api } = setUp();
    expect(api.handlers['item.state']).toBeUndefined();
    expect(api.handlers['item.update']).toBeUndefined();
  });

  it('tells a frame which files someone else changed, and nothing about the rest of the item', () => {
    const { doc, api, events } = setUp();
    writeItemText(doc, 'notes/a.md', 'one');
    expect(events).toEqual([['item.files', { paths: ['notes/a.md'] }]]);
    events.length = 0;
    // A change outside its files (a comment's root, say) isn't news to the frame.
    doc.transact(() => doc.get('comments').setAttr('t1', { body: 'secret' }));
    expect(events).toEqual([]);
    // Its own writes aren't echoed back to it.
    api.handlers['item.files.write']!({ path: 'index.html', text: '<p>Bye</p>' });
    expect(events).toEqual([]);
    api.handlers['item.files.delete']!({ path: 'notes/a.md' });
    expect(events).toEqual([]);
    setTitle(doc, 'Renamed');
    expect(events).toEqual([['item.meta', { title: 'Renamed' }]]);
  });

  it('opens only web links, of a sane length', () => {
    const { api, links } = setUp();
    const open = api.handlers['ui.openLink']!;
    for (const url of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'penmoss://x',
      'not a url',
      'data:text/html,hi',
    ]) {
      expect(() => open({ url }), url).toThrow('Only web links open');
    }
    expect(() => open({ url: 'https://example.com/?d=' + 'x'.repeat(2000) })).toThrow('too long');
    open({ url: 'https://example.com/a' });
    expect(links).toEqual(['https://example.com/a']);
  });
});
