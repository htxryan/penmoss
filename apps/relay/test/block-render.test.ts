import { describe, expect, it } from 'vitest';
import { renderBlock, type BlockBrowser, type BlockRequest } from '../src/block-render';

// PEN-296 T5: a block drawn in Browser Rendering reaches only its plug-in's own files.

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7];

function browser(answer: string | null, asks: string[]) {
  const log: string[] = [];
  let closed = false;
  const launch = () => {
    let handle: ((request: BlockRequest) => void) | null = null;
    const made: BlockBrowser = {
      newPage: () =>
        Promise.resolve({
          setViewport: () => Promise.resolve(),
          setRequestInterception: () => Promise.resolve(),
          evaluateOnNewDocument: () => Promise.resolve(),
          on: (_event, listen) => {
            handle = listen;
          },
          goto: async () => {
            for (const url of asks) {
              handle?.({
                url: () => url,
                isNavigationRequest: () => false,
                abort: () => {
                  log.push(`abort ${url}`);
                  return Promise.resolve();
                },
                continue: () => {
                  log.push(`continue ${url}`);
                  return Promise.resolve();
                },
                respond: (response) => {
                  log.push(
                    `${response.status} ${url} ${response.headers['content-type'] ?? ''} ${response.headers['content-security-policy'] ? 'csp' : ''}`.trim(),
                  );
                  return Promise.resolve();
                },
              });
            }
            await new Promise((resolve) => setTimeout(resolve, 0));
            return null;
          },
          evaluate: () => Promise.resolve(answer),
        }),
      close: () => {
        closed = true;
        return Promise.resolve();
      },
    };
    return Promise.resolve(made);
  };
  return { launch, log, closed: () => closed };
}

const job = {
  editor: 'editor.html',
  picture: 'png' as const,
  source: 'HI',
  file: (path: string) =>
    Promise.resolve(path === 'editor.html' ? new TextEncoder().encode('<p>x</p>') : null),
};

const said = (bytes: number[] | null) =>
  JSON.stringify({ picture: bytes ? btoa(String.fromCharCode(...bytes)) : null });

describe('a block drawn on the relay', () => {
  it('serves the plug-in’s files under its CSP and refuses everything else', async () => {
    const { launch, log, closed } = browser(said(PNG), [
      'https://plugin.penmoss.invalid/editor.html',
      'https://plugin.penmoss.invalid/missing.js',
      'https://example.com/steal',
      'data:image/png;base64,AA',
    ]);
    expect(await renderBlock(launch, job)).toEqual(new Uint8Array(PNG));
    expect([...log].sort()).toEqual(
      [
        '200 https://plugin.penmoss.invalid/editor.html text/html; charset=utf-8 csp',
        '404 https://plugin.penmoss.invalid/missing.js',
        'abort https://example.com/steal',
        'continue data:image/png;base64,AA',
      ].sort(),
    );
    expect(closed()).toBe(true);
  });

  it('gives nothing for a cancel, or a picture that isn’t of its type, or no answer in time', async () => {
    expect(await renderBlock(browser(said(null), []).launch, job)).toBeNull();
    expect(await renderBlock(browser(said([1, 2, 3]), []).launch, job)).toBeNull();
    expect(await renderBlock(browser(null, []).launch, job, 300)).toBeNull();
  });
});
