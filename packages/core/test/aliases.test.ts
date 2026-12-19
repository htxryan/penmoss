import { describe, expect, it } from 'vitest';
import { aliasHit, aliasesOf, aliasSnippet } from '../src/aliases';
import { extractAttachments } from '../src/links';
import { extractTasks } from '../src/tasks';

describe('aliasesOf', () => {
  it('reads a list or one text, trimmed and each once', () => {
    expect(aliasesOf({ aliases: ['PM', ' Penmoss Plan ', 'pm', ''] })).toEqual([
      'PM',
      'Penmoss Plan',
    ]);
    expect(aliasesOf({ aliases: 'PM' })).toEqual(['PM']);
    expect(aliasesOf({ aliases: null })).toEqual([]);
    expect(aliasesOf({})).toEqual([]);
    expect(aliasesOf(undefined)).toEqual([]);
    expect(aliasesOf({ aliases: [2026, { a: 1 }] })).toEqual(['2026']);
  });
});

describe('aliasHit', () => {
  const aliases = ['Veg Patch', 'Allotment', 'Café Notes'];
  it('prefers the whole alias, then its start, then a word', () => {
    expect(aliasHit(aliases, 'allotment')).toBe('Allotment');
    expect(aliasHit(aliases, 'veg')).toBe('Veg Patch');
    expect(aliasHit(aliases, 'patch')).toBe('Veg Patch');
    expect(aliasHit(aliases, 'cafe')).toBe('Café Notes');
    expect(aliasHit(['Patch Notes', 'Veg Patch'], 'patch')).toBe('Patch Notes');
  });

  it('is null for no match or no query', () => {
    expect(aliasHit(aliases, 'atch')).toBeNull();
    expect(aliasHit(aliases, '  ')).toBeNull();
    expect(aliasHit([], 'veg')).toBeNull();
  });

  it('says how it was found', () => {
    expect(aliasSnippet('PM')).toBe('Also Called \u0002PM\u0003');
  });
});

describe('extractTasks', () => {
  it('reads each task, nested ones too, with its state', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [
                {
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: 'Buy ' },
                    { type: 'text', text: 'seeds' },
                  ],
                },
                {
                  type: 'taskList',
                  content: [
                    {
                      type: 'taskItem',
                      attrs: { checked: true },
                      content: [
                        { type: 'paragraph', content: [{ type: 'text', text: 'Pick a shop' }] },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(extractTasks(doc).map(({ text, checked }) => ({ text, checked }))).toEqual([
      { text: 'Buy seeds', checked: false },
      { text: 'Pick a shop', checked: true },
    ]);
  });
});

describe('extractAttachments', () => {
  it('lists the notebook’s pictures and files once, leaving web ones out', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'image', attrs: { src: 'attachments/abc.png', alt: 'Bed plan' } },
        { type: 'image', attrs: { src: 'https://example.com/x.png' } },
        {
          type: 'paragraph',
          content: [
            { type: 'attachment', attrs: { href: 'attachments/def.pdf', name: 'Seeds.pdf' } },
          ],
        },
        { type: 'image', attrs: { src: 'attachments/abc.png' } },
      ],
    };
    expect(extractAttachments(doc)).toEqual([
      { path: 'attachments/abc.png', name: 'Bed plan' },
      { path: 'attachments/def.pdf', name: 'Seeds.pdf' },
    ]);
  });
});
