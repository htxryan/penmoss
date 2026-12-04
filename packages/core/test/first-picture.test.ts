/** A note's first picture (PEN-270): the first image in its body, however deep. */
import { describe, expect, it } from 'vitest';
import { firstPicture } from '../src/links';

describe('firstPicture', () => {
  it('finds the first image, inside lists and quotes too', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'image', attrs: { src: 'attachments/one.png' } }],
            },
          ],
        },
        { type: 'image', attrs: { src: 'attachments/two.png' } },
      ],
    };
    expect(firstPicture(doc)).toBe('attachments/one.png');
  });

  it('is undefined for a note with none', () => {
    expect(firstPicture({ type: 'doc', content: [{ type: 'paragraph' }] })).toBeUndefined();
    expect(
      firstPicture({ type: 'doc', content: [{ type: 'image', attrs: { src: '' } }] }),
    ).toBeUndefined();
  });
});
