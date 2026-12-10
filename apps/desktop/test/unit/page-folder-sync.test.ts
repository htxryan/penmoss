import { describe, expect, it } from 'vitest';
import { asideName, reconcile } from '../../src/page-folder-sync';

const map = (entries: Record<string, string>) => new Map(Object.entries(entries));

describe('opening a page’s folder again (PEN-334)', () => {
  it('writes the page’s files into a new folder, and removes what the page lacks', () => {
    expect(
      reconcile(map({ 'index.html': 'a', 'app.js': 'b' }), map({ 'old.js': 'x' }), map({})),
    ).toEqual({
      toPage: [],
      keepAside: [],
      fromPage: ['app.js', 'index.html'],
      removeFromFolder: ['old.js'],
    });
  });

  it('takes an edit saved in the folder while Penmoss was closed into the page', () => {
    const last = map({ 'index.html': 'a', 'app.js': 'b', 'gone.css': 'c' });
    const page = map({ 'index.html': 'a', 'app.js': 'b', 'gone.css': 'c' });
    const folder = map({ 'index.html': 'a2', 'app.js': 'b', 'new.css': 'n' });
    expect(reconcile(page, folder, last)).toEqual({
      toPage: ['gone.css', 'index.html', 'new.css'],
      keepAside: [],
      fromPage: [],
      removeFromFolder: [],
    });
  });

  it('writes the page’s change when the folder’s copy is as it was', () => {
    const last = map({ 'index.html': 'a' });
    expect(
      reconcile(map({ 'index.html': 'a2' }), map({ 'index.html': 'a' }), last).fromPage,
    ).toEqual(['index.html']);
  });

  it('changed in both: the page’s wins, and the folder’s is kept aside', () => {
    const last = map({ 'index.html': 'a' });
    expect(reconcile(map({ 'index.html': 'p' }), map({ 'index.html': 'f' }), last)).toEqual({
      toPage: [],
      keepAside: ['index.html'],
      fromPage: ['index.html'],
      removeFromFolder: [],
    });
    expect(asideName('css/site.css', new Date('2026-12-09T10:00:00Z'))).toBe(
      'css/.site.css.mine-2026-12-09T10-00-00-000Z',
    );
  });
});
