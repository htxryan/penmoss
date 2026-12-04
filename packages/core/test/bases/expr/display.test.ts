import { describe, expect, it } from 'vitest';
import { ev } from './helpers';

describe('images, icons and HTML', () => {
  it('are made by their functions and say their text', () => {
    expect(ev('image(file.embeds[0])')).toEqual({ kind: 'image', text: 'covers/dune.jpg' });
    expect(ev('icon("star").toString()')).toBe('star');
    expect(ev('html("<b>x</b>").isType("html")')).toBe(true);
    expect(ev('image(this)')).toEqual({ kind: 'image', text: 'People/Frank Herbert.md' });
  });

  it('compare by their text', () => {
    expect(ev('icon("star") == icon("star")')).toBe(true);
    expect(ev('icon("star") == image("star")')).toBe(false);
  });
});
