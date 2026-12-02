/** Web clips (PEN-213): a fetched page read into a clipped note. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as core from '@penmoss/core';
import { CLIP_LIMITS, decodePage } from '@penmoss/core/clip';
import { describe, expect, it } from 'vitest';
import {
  clipNote,
  composeClip,
  hostAndPath,
  ownWords,
  pageMarkdown,
  readPage,
  type ReadPage,
} from '../src/clip';

const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(import.meta.dirname, 'clip-fixtures', name)));
const page = (name: string) => decodePage(fixture(name), 'text/html');
const ADDRESS = 'https://garden.example/veg/tomatoes';
const read = (html: string, url = ADDRESS) => readPage(html, url, new DOMParser());
const path = (i: number) => `attachments/${String(i).padStart(64, 'a')}.jpg`;

describe('readPage', () => {
  const article = read(page('article.html'));

  it('reads the title, credit and day from the page', () => {
    expect(article.title).toBe('How to Grow Tomatoes');
    expect(article.byline).toBe('Ada Gardener');
    expect(article.site).toBe('Garden Notes');
    expect(article.published).toBe('2026-11-30');
  });

  it('keeps the article and leaves out the page around it', () => {
    expect(article.html).toContain('Tomatoes are among the most rewarding crops');
    expect(article.html).toContain('Common Problems');
    for (const outside of ['Ten best roses', 'About us', 'Privacy', 'window.track', '.ad']) {
      expect(article.html).not.toContain(outside);
    }
  });

  it('drops the heading that repeats the title, and the "By" line', () => {
    expect(article.html).not.toMatch(/<h1/);
    expect(article.html).not.toContain('By Ada Gardener');
    expect(article.html).toContain('<h2>Sowing</h2>');
  });

  it('makes links absolute, and drops links within the page', () => {
    expect(article.html).toContain('href="https://garden.example/feed"');
    expect(article.html).toContain('href="https://example.org/problems#rot"');
    expect(article.html).not.toContain('#comments');
  });

  it('finds every picture once, lazy ones and the widest fitting srcset size, not pixels', () => {
    expect(article.pictures).toEqual([
      'https://garden.example/img/seedlings.jpg',
      'https://garden.example/veg/lazy/truss.jpg',
      'https://garden.example/img/harvest-1600.webp',
      'https://garden.example/img/thumb.jpg',
    ]);
  });

  it('keeps at most CLIP_LIMITS.pictures pictures, the rest as their alt text', () => {
    const many = Array.from(
      { length: CLIP_LIMITS.pictures + 5 },
      (_, i) =>
        `<p>Picture ${i} of the garden in the morning light.</p><img src="/p${i}.jpg" alt="Bed ${i}">`,
    ).join('');
    const result = read(`<html><body><article><h1>Beds</h1>${many}</article></body></html>`);
    expect(result.pictures).toHaveLength(CLIP_LIMITS.pictures);
    expect(result.html).toContain(`Bed ${CLIP_LIMITS.pictures + 4}`);
  });

  it('gives no text for a page without an article, but still its title', () => {
    for (const name of ['no-article.html', 'script-drawn.html']) {
      const result = read(page(name));
      expect(result.html).toBeNull();
      expect(result.pictures).toEqual([]);
    }
    expect(read(page('no-article.html')).title).toBe('Sign in');
  });

  it('reads a page in its own encoding', () => {
    const result = read(page('latin1.html'));
    expect(result.title).toBe('Café Notes');
    expect(result.html).toContain('crème brûlée');
  });
});

describe('pageMarkdown', () => {
  it('writes the article as Markdown, with stored pictures pointing at their files', () => {
    const article = read(page('article.html'));
    const stored = new Map([
      [article.pictures[0]!, path(0)],
      [article.pictures[2]!, path(2)],
    ]);
    const markdown = pageMarkdown(article, stored, new DOMParser(), core);
    expect(markdown).toMatch(/^Tomatoes are among/);
    expect(markdown).toContain('## Sowing');
    expect(markdown).toContain('### Common Problems');
    expect(markdown).toContain('[high-potash feed](https://garden.example/feed)');
    expect(markdown).toContain(`![Tomato seedlings|800x600](${path(0)})`);
    expect(markdown).toContain(`![The harvest](${path(2)})`);
    // Pictures not stored become their alt text: never a link to the website.
    expect(markdown).toContain('A ripening truss');
    expect(markdown).not.toContain('truss.jpg');
    expect(markdown).not.toContain('thumb.jpg');
  });

  it('is empty for a page with no text', () => {
    expect(pageMarkdown(read(page('no-article.html')), new Map(), new DOMParser(), core)).toBe('');
  });
});

describe('clipNote', () => {
  const clipped = {
    title: 'How to Grow Tomatoes',
    byline: 'Ada Gardener',
    site: 'Garden Notes',
    published: '2026-11-30',
    markdown: 'Tomatoes are among the most rewarding crops.',
  };

  it('puts the link first, then the credit, the words, the text and the screenshot', () => {
    const note = clipNote({
      url: ADDRESS,
      finalUrl: `${ADDRESS}/`,
      text: `${ADDRESS}\nFor the greenhouse beds`,
      page: clipped,
      screenshot: { path: path(9), cut: false },
    });
    expect(note.title).toBe('How to Grow Tomatoes');
    expect(note.source).toBe(`${ADDRESS}/`);
    expect(note.body).toBe(
      [
        `<${ADDRESS}>`,
        '*Ada Gardener · Garden Notes · 30 November 2026*',
        'For the greenhouse beds',
        'Tomatoes are among the most rewarding crops.',
        '## Screenshot',
        `![Screenshot of How to Grow Tomatoes](${path(9)})`,
      ].join('\n\n'),
    );
  });

  it('says when the page had no text, and when the screenshot was cut', () => {
    const note = clipNote({
      url: ADDRESS,
      text: ADDRESS,
      page: { ...clipped, byline: null, site: null, published: null, markdown: '' },
      screenshot: { path: path(1), cut: true },
    });
    expect(note.body).toContain('No readable text on this page.');
    expect(note.body).toContain('The screenshot stops at 16,384 pixels; the page is longer.');
    expect(note.body).not.toContain('*');
  });

  it('titles a screenshot-only clip by the address', () => {
    const note = clipNote({
      url: ADDRESS,
      text: ADDRESS,
      page: null,
      screenshot: { path: path(1), cut: false },
    });
    expect(note.title).toBe('garden.example/veg/tomatoes');
    expect(note.body).not.toContain('No readable text');
  });

  it('escapes Markdown in the credit and the title', () => {
    const note = clipNote({
      url: ADDRESS,
      text: ADDRESS,
      page: {
        ...clipped,
        title: 'Grow *more* [beans]',
        byline: 'A_B',
        site: null,
        published: null,
      },
      screenshot: { path: path(1), cut: false },
    });
    expect(note.body).toContain('*A\\_B*');
    expect(note.body).toContain('![Screenshot of Grow \\*more\\* \\[beans\\]]');
  });
});

describe('ownWords', () => {
  it('leaves out the link, and a first line that is the page title (Android shares that)', () => {
    expect(ownWords(`How to Grow Tomatoes\n${ADDRESS}`, ADDRESS, 'How to grow tomatoes')).toBe('');
    expect(ownWords(`${ADDRESS}\n\n\nFor the beds  `, ADDRESS, 'X')).toBe('For the beds');
    expect(ownWords(`Read this: ${ADDRESS} soon`, ADDRESS, null)).toBe('Read this:  soon');
    // Android's share sheet writes the link as an autolink.
    expect(ownWords(`For the beds\n<${ADDRESS}>`, ADDRESS, null)).toBe('For the beds');
  });
});

describe('hostAndPath', () => {
  it('names a page by its host and path', () => {
    expect(hostAndPath('https://www.example.com/a/b/')).toBe('example.com/a/b');
    expect(hostAndPath('https://example.com/caf%C3%A9')).toBe('example.com/café');
  });
});

describe('composeClip', () => {
  it('makes the note from a page read elsewhere and sent as JSON (Android’s engine page)', () => {
    const sent = JSON.parse(JSON.stringify(read(page('article.html')))) as ReadPage;
    const note = composeClip(
      {
        url: 'https://garden.example/moved',
        finalUrl: ADDRESS,
        text: 'https://garden.example/moved\nFor the beds',
        read: sent,
        stored: new Map([[sent.pictures[0]!, path(0)]]),
        screenshot: { path: path(9), cut: false },
      },
      new DOMParser(),
      core,
    );
    expect(note.title).toBe('How to Grow Tomatoes');
    expect(note.source).toBe(ADDRESS);
    expect(note.body).toMatch(/^<https:\/\/garden\.example\/moved>\n\n\*Ada Gardener/);
    expect(note.body).toContain('For the beds');
    expect(note.body).toContain(`![Tomato seedlings|800x600](${path(0)})`);
    expect(note.body).toContain(
      `## Screenshot\n\n![Screenshot of How to Grow Tomatoes](${path(9)})`,
    );
  });

  it('names the page by its address when only a screenshot was asked for', () => {
    const note = composeClip(
      {
        url: ADDRESS,
        finalUrl: ADDRESS,
        text: ADDRESS,
        read: null,
        stored: new Map(),
        screenshot: { path: path(1), cut: true },
      },
      new DOMParser(),
      core,
    );
    expect(note.title).toBe('garden.example/veg/tomatoes');
    expect(note.body).not.toContain('No readable text');
    expect(note.body).toContain('the page is longer');
  });
});
