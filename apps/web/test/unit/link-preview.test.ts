// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HIDE_AFTER_MS,
  HoverIntent,
  SHOW_AFTER_MS,
} from '../../src/notes/link-preview/hover-intent';
import { placePreview } from '../../src/notes/link-preview/place';
import { previewTargetOf } from '../../src/notes/link-preview/targets';

// PEN-369: the hover preview's timing, where it goes, and what it previews.

describe('when the preview shows and goes', () => {
  let shown: string[];
  let intent: HoverIntent<string>;
  beforeEach(() => {
    vi.useFakeTimers();
    shown = [];
    intent = new HoverIntent<string>({
      show: (target) => shown.push(target),
      hide: () => shown.push('hide'),
      same: (a, b) => a === b,
    });
  });
  afterEach(() => vi.useRealTimers());

  it('shows after a rest on the link, and not if the pointer moves on first', () => {
    intent.enter('a', false);
    vi.advanceTimersByTime(SHOW_AFTER_MS - 1);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual(['a']);

    intent.close();
    intent.enter('b', false);
    vi.advanceTimersByTime(SHOW_AFTER_MS / 2);
    intent.leave();
    vi.advanceTimersByTime(SHOW_AFTER_MS);
    expect(shown).toEqual(['a', 'hide']);
  });

  it('shows at once with ⌘, held or pressed while resting', () => {
    intent.enter('a', true);
    expect(shown).toEqual(['a']);
    intent.close();
    intent.enter('b', false);
    intent.now();
    expect(shown).toEqual(['a', 'hide', 'b']);
  });

  it('stays while the pointer crosses into the preview, and goes after it leaves both', () => {
    intent.enter('a', true);
    intent.leave();
    vi.advanceTimersByTime(HIDE_AFTER_MS - 1);
    intent.hold();
    vi.advanceTimersByTime(HIDE_AFTER_MS * 2);
    expect(shown).toEqual(['a']);
    intent.leave();
    vi.advanceTimersByTime(HIDE_AFTER_MS);
    expect(shown).toEqual(['a', 'hide']);
    expect(intent.shown).toBe(false);
  });

  it('closes one link’s preview for another’s, which waits its own rest', () => {
    intent.enter('a', true);
    intent.enter('b', false);
    expect(shown).toEqual(['a', 'hide']);
    vi.advanceTimersByTime(SHOW_AFTER_MS);
    expect(shown).toEqual(['a', 'hide', 'b']);
    // The same link again (the pointer moved within it) changes nothing.
    intent.enter('b', false);
    expect(shown).toEqual(['a', 'hide', 'b']);
  });
});

describe('where the preview goes', () => {
  const view = { width: 1000, height: 800 };
  const size = { width: 400, height: 300 };

  it('goes below its link, inside the window', () => {
    const place = placePreview({ top: 100, left: 900, width: 50, height: 20 }, size, view);
    expect(place).toMatchObject({ side: 'below', top: 126, left: 592 });
  });

  it('goes above when there is more room there, and never over the link', () => {
    const anchor = { top: 700, left: 10, width: 50, height: 20 };
    const place = placePreview(anchor, size, view);
    expect(place.side).toBe('above');
    expect(place.top + Math.min(size.height, place.maxHeight)).toBeLessThanOrEqual(anchor.top);
  });
});

describe('what the pointer is over', () => {
  const html = (markup: string) => {
    document.body.innerHTML = markup;
    return document.body;
  };

  it('reads a wikilink, its section, a Backlinks row and a search result', () => {
    const root = html(`
      <div class="ProseMirror">
        <a class="pm-wikilink" data-note-id="N1" data-heading="Beds" data-state="resolved"><b>Garden</b></a>
        <a class="pm-wikilink" data-note-id="N2" data-state="broken">Gone</a>
        <a class="pm-wikilink" data-state="unresolved">New</a>
      </div>
      <a class="bl-title" data-preview-note="N3">Seeds</a>
      <div class="search-hit" data-note-id="N4"><span>Hit</span></div>
      <div class="pm-link-preview"><a class="pm-wikilink" data-note-id="N5">Nested</a></div>`);
    expect(previewTargetOf(root.querySelector('b'))).toMatchObject({
      kind: 'note',
      noteId: 'N1',
      heading: 'Beds',
    });
    expect(previewTargetOf(root.querySelectorAll('a')[1]!)).toBeNull();
    expect(previewTargetOf(root.querySelectorAll('a')[2]!)).toBeNull();
    expect(previewTargetOf(root.querySelector('.bl-title'))).toMatchObject({ noteId: 'N3' });
    expect(previewTargetOf(root.querySelector('.search-hit span'))).toMatchObject({
      noteId: 'N4',
      heading: null,
    });
    // Nothing previews inside a preview.
    expect(previewTargetOf(root.querySelector('.pm-link-preview a'))).toBeNull();
  });

  it('reads a footnote reference’s definition and an inline footnote’s text', () => {
    const root = html(`
      <div class="ProseMirror">
        <p>Sun<sup class="pm-footnote-ref" data-label="Src">1</sup>
          <span class="pm-inline-footnote"><span class="pm-inline-footnote-face" data-markdown="Water daily">2</span></span>
          <sup class="pm-footnote-ref" data-label="none" data-state="missing">[^none]</sup></p>
        <div class="pm-footnote-def" data-label="src"><div class="pm-footnote-text"><p>Six hours.</p></div></div>
      </div>`);
    const [ref, , missing] = root.querySelectorAll<HTMLElement>('sup, .pm-inline-footnote');
    const target = previewTargetOf(ref!);
    expect(target).toMatchObject({ kind: 'footnote', number: '1', text: null });
    const fragment = target?.kind === 'footnote' ? target.content() : null;
    expect(fragment?.textContent).toBe('Six hours.');
    expect(previewTargetOf(root.querySelector('.pm-inline-footnote-face'))).toMatchObject({
      kind: 'footnote',
      number: '2',
      text: 'Water daily',
    });
    const none = previewTargetOf(missing!);
    expect(none?.kind === 'footnote' ? none.content() : 'x').toBeNull();
  });
});
