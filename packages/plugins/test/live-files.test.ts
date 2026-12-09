import { ChangeSet, Text } from '@codemirror/state';
import { readItemText, writeItemText } from '@penmoss/model/item';
import { LiveFile, type FileEvent } from '@penmoss/plugin-pages/live';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { liveFiles, spanChange } from '../src/frame/live-files';

/**
 * A Source editor and the host over one port: answers and events arrive in the order the host
 * sent them, when `deliver` says, as a MessagePort would.
 */
function setUp(text: string) {
  const doc = new Y.Doc();
  writeItemText(doc, 'app.js', text);
  const queue: (() => void)[] = [];
  const host = liveFiles(doc, {});
  let editor = Text.of(text.split('\n'));
  // eslint-disable-next-line prefer-const -- made once the bridge exists.
  let file: LiveFile;
  host.started({
    emit: (event, data) => {
      if (event === 'item.file.changed') queue.push(() => file.remote(data as FileEvent));
    },
    close: () => undefined,
  });
  const bridge = {
    call: (method: string, params?: unknown) =>
      new Promise((resolve, reject) => {
        let result: unknown;
        try {
          result = host.handlers[method]!(params);
        } catch (error) {
          queue.push(() => reject(error instanceof Error ? error : new Error(String(error))));
          return;
        }
        queue.push(() => resolve(result));
      }),
  };
  file = new LiveFile(
    bridge,
    'app.js',
    (changes) => {
      editor = changes.apply(editor);
    },
    () => undefined,
  );
  const deliver = async () => {
    while (queue.length > 0) {
      queue.shift()!();
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  const type = (at: number, insert: string, remove = 0) => {
    const changes = ChangeSet.of({ from: at, to: at + remove, insert }, editor.length);
    editor = changes.apply(editor);
    file.local(changes);
  };
  return {
    doc,
    file,
    deliver,
    type,
    editor: () => editor.toString(),
    stored: () => readItemText(doc, 'app.js'),
  };
}

describe('a file edited live (PEN-297 T6)', () => {
  it('finds the one replacement between two texts', () => {
    expect(spanChange('abc', 'abc')).toBeNull();
    expect(spanChange('hello world', 'hello brave world')).toEqual([6, 6, 'brave ']);
    expect(spanChange('aaa', 'aa')).toEqual([2, 3, '']);
  });

  it('sends its typing to the item, and hears an agent’s edit while typing, losing neither', async () => {
    const live = setUp('let a = 1;\nlet b = 2;\n');
    const opening = live.file.open();
    await live.deliver();
    await opening;
    live.type(0, '// top\n');
    // An agent adds a line at the end before the editor hears of the first change.
    writeItemText(live.doc, 'app.js', `${live.stored()}let c = 3;\n`);
    live.type(6, ' note');
    await live.deliver();
    await live.deliver();
    const want = '// top note\nlet a = 1;\nlet b = 2;\nlet c = 3;\n';
    expect(live.stored()).toBe(want);
    expect(live.editor()).toBe(want);
    expect(live.file.settled).toBe(true);
  });

  it('sends again what the host refused as stale, mapped over what it missed', async () => {
    const live = setUp('one two three');
    const opening = live.file.open();
    await live.deliver();
    await opening;
    // Someone else's change lands first; the editor's, made on the old text, follows it.
    writeItemText(live.doc, 'app.js', 'zero one two three');
    live.type(13, ' four');
    await live.deliver();
    await live.deliver();
    expect(live.stored()).toBe('zero one two three four');
    expect(live.editor()).toBe('zero one two three four');
  });

  it('stays the same text on both sides through many edits each way', async () => {
    const live = setUp('');
    const opening = live.file.open();
    await live.deliver();
    await opening;
    for (let round = 0; round < 30; round++) {
      live.type(live.editor().length, `e${round};`);
      const now = readItemText(live.doc, 'app.js') ?? '';
      writeItemText(live.doc, 'app.js', `r${round};${now}`);
      if (round % 3 === 0) await live.deliver();
    }
    await live.deliver();
    await live.deliver();
    expect(live.editor()).toBe(live.stored());
    for (let round = 0; round < 30; round++) {
      expect(live.stored()).toContain(`e${round};`);
      expect(live.stored()).toContain(`r${round};`);
    }
  });

  it('refuses changes outside the file, and to a file not open', () => {
    const doc = new Y.Doc();
    writeItemText(doc, 'a.txt', 'abc');
    const host = liveFiles(doc, {});
    expect(() =>
      host.handlers['item.files.change']!({ path: 'a.txt', version: 0, changes: [] }),
    ).toThrow('Open the file first');
    host.handlers['item.files.open']!({ path: 'a.txt' });
    expect(() =>
      host.handlers['item.files.change']!({ path: 'a.txt', version: 0, changes: [[2, 9, 'x']] }),
    ).toThrow('inside the file');
    expect(() =>
      host.handlers['item.files.change']!({
        path: 'a.txt',
        version: 0,
        changes: [
          [2, 3, 'x'],
          [0, 1, 'y'],
        ],
      }),
    ).toThrow('in order');
    expect(host.handlers['item.files.change']!({ path: 'a.txt', version: 5, changes: [] })).toEqual(
      {
        stale: true,
        version: 0,
      },
    );
  });

  it('tells the editor when its file is deleted', () => {
    const doc = new Y.Doc();
    writeItemText(doc, 'a.txt', 'abc');
    const host = liveFiles(doc, {});
    const events: unknown[] = [];
    host.started({ emit: (_event, data) => events.push(data), close: () => undefined });
    host.handlers['item.files.open']!({ path: 'a.txt' });
    doc.transact(() => doc.get('files').deleteAttr('a.txt'));
    expect(events).toEqual([{ path: 'a.txt', deleted: true }]);
  });
});
