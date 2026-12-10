import { writeItemText } from '@penmoss/model/item';
import type { Handler } from '@penmoss/plugin-runner/host';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { pageFrames, type FramePlatform } from '../src/frame/page-frames';

/** A page frame started on a stand-in platform, and the calls the page's own frame answers. */
async function startPage(ui?: { openLink: (url: string) => void }) {
  const doc = new Y.Doc();
  writeItemText(doc, 'index.html', '<a href="https://example.com/">Test Link</a>');
  let pageHandlers: Record<string, Handler> = {};
  const platform: FramePlatform = {
    host: () =>
      ({
        expect: (_token: string, options: { handlers: Record<string, Handler> }) => {
          pageHandlers = options.handlers;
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
    ui: ui ? { toast: () => {}, openNote: () => {}, ...ui } : undefined,
  });
  await frames.handlers['frames.page']!({});
  return pageHandlers;
}

describe('a page’s own frame (PEN-332)', () => {
  it('sends a link clicked in the page to Open Link?, as a viewer’s link is', async () => {
    const links: string[] = [];
    const handlers = await startPage({ openLink: (url) => links.push(url) });
    await handlers['ui.openLink']!({ url: 'https://example.com/' });
    expect(links).toEqual(['https://example.com/']);
    // Only web links, as for a viewer.
    expect(() => handlers['ui.openLink']!({ url: 'javascript:alert(1)' })).toThrow(
      'Only web links open',
    );
  });

  it('answers no other ui call from the page', async () => {
    const handlers = await startPage({ openLink: () => {} });
    expect(handlers['ui.toast']).toBeUndefined();
    expect(handlers['ui.openNote']).toBeUndefined();
  });
});
