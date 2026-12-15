import { writeItemText } from '@penmoss/model/item';
import { setPageKv } from '@penmoss/model/page-data';
import type { Handler } from '@penmoss/plugin-runner/host';
import * as Y from '@y/y';
import { describe, expect, it, vi } from 'vitest';
import { pageFrames, type FramePlatform } from '../src/frame/page-frames';

/** A page frame started on a stand-in platform, and the calls the page's own frame answers. */
async function startPage(options?: {
  ui?: { openLink: (url: string) => void };
  pageJson?: string;
  grantedChat?: boolean;
  chat?: {
    status: () => { connected: boolean; targetLabel?: string };
    send: (message: string) => Promise<{ sent: boolean }>;
  };
}) {
  const doc = new Y.Doc();
  writeItemText(doc, 'index.html', '<a href="https://example.com/">Test Link</a>');
  if (options?.pageJson) writeItemText(doc, 'page.json', options.pageJson);
  let pageHandlers: Record<string, Handler> = {};
  const emitted: Array<[string, unknown]> = [];
  const platform: FramePlatform = {
    host: () =>
      ({
        expect: (
          _token: string,
          opts: {
            handlers: Record<string, Handler>;
            onStarted?: (frame: { emit: (event: string, payload: unknown) => void }) => void;
          },
        ) => {
          pageHandlers = opts.handlers;
          opts.onStarted?.({
            emit: (event: string, payload: unknown) => {
              emitted.push([event, payload]);
            },
          });
          return () => undefined;
        },
      }) as unknown as ReturnType<FramePlatform['host']>,
    sign: () => Promise.resolve({ url: 'https://frames.example/run', token: 't' }),
    theme: () => ({}) as ReturnType<FramePlatform['theme']>,
    attachment: () => Promise.resolve(null),
  };
  const frames = pageFrames({
    platform,
    doc,
    item: { id: 'p', kind: 'page', title: 'Test Page' },
    allowed: true,
    viewer: () => null,
    ui: options?.ui ? { toast: () => {}, openNote: () => {}, ...options.ui } : undefined,
    access: options?.chat
      ? {
          grant: () =>
            options.grantedChat
              ? {
                  permissions: ['chat'],
                  network: [],
                  refused: { permissions: [], network: [] },
                }
              : {
                  permissions: [],
                  network: [],
                  refused: { permissions: ['chat'], network: [] },
                },
          ask: () => Promise.resolve(),
          data: {
            queryBase: () => Promise.reject(new Error('unused')),
            searchNotes: () => Promise.resolve([]),
            readNote: () => Promise.reject(new Error('unused')),
            listTags: () => Promise.resolve([]),
            onChange: () => () => undefined,
          },
          chat: options.chat,
        }
      : undefined,
  });
  await frames.handlers['frames.page']!({});
  return { handlers: pageHandlers, doc, emitted, dispose: () => frames.dispose() };
}

describe('a page’s own frame (PEN-332, PEN-342)', () => {
  it('sends a link clicked in the page to Open Link?, as a viewer’s link is', async () => {
    const links: string[] = [];
    const { handlers, dispose } = await startPage({ ui: { openLink: (url) => links.push(url) } });
    await handlers['ui.openLink']!({ url: 'https://example.com/' });
    expect(links).toEqual(['https://example.com/']);
    // Only web links, as for a viewer.
    expect(() => handlers['ui.openLink']!({ url: 'javascript:alert(1)' })).toThrow(
      'Only web links open',
    );
    dispose();
  });

  it('answers no other ui call from the page', async () => {
    const { handlers, dispose } = await startPage({ ui: { openLink: () => {} } });
    expect(handlers['ui.toast']).toBeUndefined();
    expect(handlers['ui.openNote']).toBeUndefined();
    dispose();
  });

  it('reads/writes CRDT storage (KV, shared, collections) and emits storage.changed on external updates', async () => {
    const { handlers, doc, emitted, dispose } = await startPage();
    await handlers['storage.set']!({ key: 'theme', value: 'moss' });
    expect(await handlers['storage.get']!({ key: 'theme' })).toEqual({
      exists: true,
      value: 'moss',
    });
    const added = (await handlers['storage.collection.add']!({
      collection: 'answers',
      fields: { name: 'Ryan', score: 5 },
    })) as { id: string; name: string; score: number };
    expect(added.name).toBe('Ryan');
    await handlers['storage.collection.update']!({
      collection: 'answers',
      id: added.id,
      patch: { score: 10 },
    });
    const listed = (await handlers['storage.collection.list']!({
      collection: 'answers',
    })) as Array<{
      id: string;
      score: number;
    }>;
    expect(listed).toHaveLength(1);
    expect(listed[0]!.score).toBe(10);

    // A write from another origin (e.g. sync or Page Data… dialog) emits storage.changed live.
    emitted.length = 0;
    setPageKv(doc, 'remote', 'arrived', { origin: 'sync' });
    expect(emitted).toEqual([
      ['storage.changed', { keys: ['remote'], sharedKeys: [], collections: [], local: false }],
    ]);
    dispose();
  });

  it('gates penmoss.chat.send behind the "chat" permission and rate-limits rapid sends', async () => {
    vi.useFakeTimers();
    try {
      const sent: string[] = [];
      const chat = {
        status: () => ({ connected: true, targetLabel: 'Claude Code' }),
        send: (message: string) => {
          sent.push(message);
          return Promise.resolve({ sent: true });
        },
      };
      // Without grant, chat.send refuses with not_allowed.
      const denied = await startPage({
        pageJson: JSON.stringify({ permissions: ['chat'] }),
        grantedChat: false,
        chat,
      });
      expect(() => denied.handlers['chat.send']!({ message: 'Hi' })).toThrow(
        expect.objectContaining({ code: 'not_allowed' }),
      );
      denied.dispose();

      // With grant, chat.status works and chat.send enforces a 3 s cooldown and 4,000-char limit.
      const ok = await startPage({
        pageJson: JSON.stringify({ permissions: ['chat'] }),
        grantedChat: true,
        chat,
      });
      expect(await ok.handlers['chat.status']!({})).toEqual({
        connected: true,
        targetLabel: 'Claude Code',
      });
      expect(await ok.handlers['chat.send']!({ message: 'Form submitted' })).toEqual({
        sent: true,
      });
      expect(sent).toEqual(['Form submitted']);
      expect(() => ok.handlers['chat.send']!({ message: 'Too fast' })).toThrow(
        expect.objectContaining({
          code: 'bad_request',
          message: expect.stringContaining('wait') as unknown,
        }),
      );
      vi.advanceTimersByTime(3_100);
      await ok.handlers['chat.send']!({ message: 'Second message' });
      expect(sent).toEqual(['Form submitted', 'Second message']);
      expect(() => ok.handlers['chat.send']!({ message: 'x'.repeat(4_001) })).toThrow(
        expect.objectContaining({ code: 'bad_request' }),
      );
      ok.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
