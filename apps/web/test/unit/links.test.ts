import { snippetParts } from '@penmoss/core/search';
import { initNote } from '@penmoss/model/note';
import { recordFromDoc, withoutLinks } from '@penmoss/model/records';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadBacklinks, localUnlinked, distinct, othersKey } from '../../src/notes/backlinks';
import { NoteDirectory, noteHref } from '../../src/notes/directory';
import { MAX_LIVE_EMBEDS } from '../../src/notes/embed-watcher';
import type { Notes } from '../../src/notes/service';
import { appendHeading, appendLinkParagraph, appendParagraph } from '@penmoss/model/testing';
import { testNotes } from './support/local-sources';
import { memoryNotes } from './support/memory-notes';

const stop: Notes[] = [];
afterEach(() => {
  for (const notes of stop.splice(0)) notes.stop();
});

function setup() {
  const store = memoryNotes();
  const notes = testNotes(store, { persistStorage: () => Promise.resolve(true) });
  stop.push(notes);
  return { notes, store };
}

/** Stores a note whose body has `text`, then a link to each target. */
function storeNote(
  store: ReturnType<typeof memoryNotes>,
  id: string,
  title: string,
  text: string,
  targets: Array<{ noteId: string | null; target: string }> = [],
  unsynced = false,
) {
  const replica = createYjs14Replica();
  initNote(replica.doc, { id, created: '2026-10-22T09:00:00-05:00', kind: 'note' }, title);
  if (targets.length === 0) appendParagraph(replica, text);
  for (const [index, target] of targets.entries()) {
    appendLinkParagraph(replica, index === 0 ? text : '', target, '');
  }
  store.records.set(id, recordFromDoc(id, replica.doc, { unsynced, updatedAt: 1000 }));
}

function directoryFor(notes: Notes, navigate = vi.fn()) {
  const register = vi.fn();
  const openTab = vi.fn();
  const openWindow = vi.fn();
  const directory = new NoteDirectory({
    notes,
    folderOf: (id) => (id === 'A' ? 'f1' : null),
    folderName: (id) => (id === 'f1' ? 'Projects' : null),
    register,
    navigate,
    openTab,
    openWindow,
  });
  return { directory, register, navigate, openTab, openWindow };
}

describe('embeds (T13)', () => {
  type Embedded = { embedded: Map<string, { listeners: Set<() => void> }> };

  it('follow a note: opened once for every embed of it, and closed after the last goes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { notes, store } = setup();
      storeNote(store, 'G', 'Garden', 'Raised beds');
      await notes.refreshLocal();
      const { directory } = directoryFor(notes);
      const embeds = directory.forNote('HOST');
      const first = vi.fn();
      const second = vi.fn();

      const offFirst = embeds.watch('G', first);
      const offSecond = embeds.watch('G', second);
      await vi.waitFor(() => expect(first).toHaveBeenCalled());
      expect(second).toHaveBeenCalled();
      const open = (notes as unknown as Embedded).embedded;
      expect([...open.keys()]).toEqual(['G']);
      expect(embeds.noteId).toBe('HOST');
      expect(await embeds.body('G')).toMatchObject({ type: 'doc' });

      offFirst();
      offSecond();
      // A re-render that watches again within the grace period keeps it open.
      const third = vi.fn();
      const offThird = embeds.watch('G', third);
      vi.advanceTimersByTime(5000);
      expect(open.has('G')).toBe(true);
      offThird();
      vi.advanceTimersByTime(5000);
      expect(open.has('G')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('embeds: how many notes stay open', () => {
  type Embedded = { embedded: Map<string, unknown> };

  it('keeps at most a few notes open (one socket each), and opens the next waiting one when one lets go', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { notes, store } = setup();
      const ids = Array.from({ length: 12 }, (_, i) => `N${String(i).padStart(2, '0')}`);
      for (const id of ids) storeNote(store, id, `Note ${id}`, 'Text');
      await notes.refreshLocal();
      const opened = vi.spyOn(notes, 'openNote');
      const listeners = ids.map(() => vi.fn());
      const offs = ids.map((id, i) => notes.watchNote(id, listeners[i]!));
      const open = (notes as unknown as Embedded).embedded;

      expect(MAX_LIVE_EMBEDS).toBe(8);
      expect(opened).toHaveBeenCalledTimes(8);
      expect(open.size).toBe(8);

      offs[0]!();
      offs[1]!();
      vi.advanceTimersByTime(5000);
      expect(open.size).toBe(8);
      expect([...open.keys()]).toEqual(expect.arrayContaining(['N08', 'N09']));
      await vi.waitFor(() => expect(listeners[8]).toHaveBeenCalled());

      // A watch let go of while it waits never opens its note.
      offs[10]!();
      for (const off of offs.slice(2)) off();
      vi.advanceTimersByTime(5000);
      expect(open.size).toBe(0);
      expect(opened).toHaveBeenCalledTimes(10);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('local links of notes stored before T16', () => {
  it('are computed once, in the background, and stored with the links version', async () => {
    const { notes, store } = setup();
    storeNote(store, 'A', 'Alpha', 'See ', [{ noteId: 'B', target: 'Beta' }]);
    storeNote(store, 'B', 'Beta', 'No links here');
    storeNote(store, 'C', 'Gamma', 'Nothing either');
    // A and B as an older build stored them: no links field and no version.
    for (const id of ['A', 'B']) {
      store.records.set(id, withoutLinks(store.records.get(id)!));
    }
    const update = vi.spyOn(store, 'update');

    await notes.refreshLocal();
    await vi.waitFor(() =>
      expect(notes.localLinks().find((note) => note.id === 'A')?.links).toMatchObject([
        { noteId: 'B', target: 'Beta' },
      ]),
    );
    expect(store.records.get('A')!.linksVersion).toBeGreaterThan(0);
    expect(store.records.get('B')!.linksVersion).toBeGreaterThan(0);
    // C was written with the version (it has no links): it is never recomputed.
    expect(update.mock.calls.map(([id]) => id).sort()).toEqual(['A', 'B']);

    await notes.refreshLocal();
    expect(update).toHaveBeenCalledTimes(2);
  });
});

describe('an open note’s links (T51, A936)', () => {
  it('reach the local links as they are made, before the stored record catches up', async () => {
    const { notes, store } = setup();
    storeNote(store, 'A', 'Alpha', 'Nothing yet');
    storeNote(store, 'B', 'Beta', 'No links here');
    await notes.refreshLocal();
    const listener = vi.fn();
    notes.subscribe(listener);

    const open = notes.openNote('A');
    await open.ready;
    appendLinkParagraph(open.replica, 'See ', { noteId: 'B', target: 'Beta' }, '');
    // The Local Graph and the Backlinks panel read these, and redraw as the list changes.
    await vi.waitFor(() =>
      expect(notes.localLinks().find((note) => note.id === 'A')?.links).toMatchObject([
        { noteId: 'B', target: 'Beta' },
      ]),
    );
    expect(listener).toHaveBeenCalled();
    open.close();
  });
});

describe('NoteDirectory', () => {
  it('gives current titles, fuzzy matches, exact resolution and broken links for unknown notes', async () => {
    const { notes, store } = setup();
    storeNote(store, 'A', 'Garden plan', 'beds');
    storeNote(store, 'B', 'Grocery list', 'eggs');
    await notes.refreshLocal();
    const { directory } = directoryFor(notes);

    expect(directory.title('A')).toBe('Garden plan');
    expect(directory.title('missing')).toBeNull();
    expect(directory.search('gpl', 5)).toEqual([
      { id: 'A', title: 'Garden plan', detail: 'Projects' },
    ]);
    expect(directory.resolve('grocery LIST')).toBe('B');
    // The note being edited is not offered as a link to itself.
    expect(directory.forNote('A').search('garden', 5)).toEqual([]);
  });

  it('resolves a title again once a note is made, renamed or deleted, and not at an edit', () => {
    const entry = (id: string, title: string, updatedAt = 1) => ({
      id,
      title,
      excerpt: '',
      updatedAt,
      unsynced: false,
      tags: [],
    });
    let list = [entry('A', 'Garden'), entry('B', 'Soil')];
    const notes = {
      list: () => list,
      entry: (id: string) => list.find((each) => each.id === id),
    } as unknown as Notes;
    const { directory } = directoryFor(notes);
    expect(directory.resolve('Compost')).toBeNull();
    list = [entry('A', 'Garden', 2), entry('B', 'Soil')];
    expect(directory.resolve('Compost')).toBeNull();
    expect(directory.resolve('soil')).toBe('B');
    list = [entry('A', 'Compost', 3), entry('B', 'Soil')];
    expect(directory.resolve('Compost')).toBe('A');
    expect(directory.resolve('Garden')).toBeNull();
    // Two of a name: the newest, as the list has them.
    list = [entry('C', 'Compost', 4), ...list];
    expect(directory.resolve('Compost')).toBe('C');
    list = [entry('A', 'Compost', 5), entry('C', 'Compost', 4), entry('B', 'Soil')];
    expect(directory.resolve('Compost')).toBe('A');
    list = [entry('B', 'Soil')];
    expect(directory.resolve('Compost')).toBeNull();
  });

  it('creates a note from a link, filed beside the linking note, without taking focus', async () => {
    const { notes } = setup();
    const { directory, register } = directoryFor(notes);
    const listener = vi.fn();
    directory.subscribe(listener);

    const id = directory.forNote('A').create('  Holiday ideas ')!;

    expect(directory.title(id)).toBe('Holiday ideas');
    expect(register).toHaveBeenCalledWith(id, 'f1');
    expect(notes.takeTitleFocus(id)).toBe(false);
    expect(listener).toHaveBeenCalled();
    await notes.settled(id);
    expect(await notes.body(id)).toMatchObject({ type: 'doc' });
  });

  it('opens a note at a heading', () => {
    const { notes } = setup();
    const { directory, navigate } = directoryFor(notes);
    directory.open('A', 'Beds & borders');
    expect(navigate).toHaveBeenCalledWith('/notes/A?heading=Beds%20%26%20borders');
    expect(noteHref('A')).toBe('/notes/A');
  });

  it('opens a note in a new tab or a new window, as the click asked (T45, A710)', () => {
    const { notes } = setup();
    const { directory, navigate, openTab, openWindow } = directoryFor(notes);
    directory.open('A', null, 'tab');
    expect(openTab).toHaveBeenCalledWith('/notes/A');
    directory.open('A', 'Beds', 'window');
    expect(openWindow).toHaveBeenCalledWith('A', 'Beds');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('reads a note’s headings from this device’s copy', async () => {
    const { notes, store } = setup();
    const replica = createYjs14Replica();
    appendHeading(replica, 2, 'Beds');
    store.records.set('H', recordFromDoc('H', replica.doc, { unsynced: false }));
    const { directory } = directoryFor(notes);
    expect(await directory.headings('H')).toEqual(['Beds']);
  });
});

describe('backlinks', () => {
  it('come from the local replica offline: linked with context, unlinked by title', async () => {
    const { notes, store } = setup();
    storeNote(store, 'T', 'Garden plan', 'Tomatoes');
    storeNote(store, 'S', 'Weekly review', 'Started the ', [
      { noteId: 'T', target: 'Garden plan' },
    ]);
    storeNote(store, 'M', 'Shopping', 'Seeds for the garden plan, and compost.');
    storeNote(store, 'X', 'Other', 'Gardening plans are different words.');
    await notes.refreshLocal();

    const result = await loadBacklinks(notes, 'T', 'Garden plan');

    expect(result.linked).toMatchObject([
      { id: 'S', title: 'Weekly review', mentions: [{ embed: false }] },
    ]);
    expect(result.linked[0]!.mentions[0]!.context).toEqual([
      'Started the ',
      { noteId: 'T', target: 'Garden plan', heading: null, alias: null },
    ]);
    expect(result.unlinked.map((note) => note.id)).toEqual(['M']);
    expect(result.unlinked[0]!.snippet.find((part) => part.match)?.text).toBe('garden plan');
  });

  it('look for mentions in the texts search holds, not the store’s again (A2053)', async () => {
    const { notes, store } = setup();
    storeNote(store, 'T', 'Garden plan', 'Tomatoes');
    storeNote(store, 'M', 'Shopping', 'Seeds.');
    await notes.refreshLocal();
    const read = vi.spyOn(store, 'listTexts');
    const text = 'Seeds for the garden plan.';
    let held: { noteId: string; title: string; text: string }[] | null = null;
    notes.lendTexts(() => held && Promise.resolve(held));
    // Not held yet: from the store.
    expect((await loadBacklinks(notes, 'T', 'Garden plan', 'now')).unlinked).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
    held = [
      { noteId: 'M', title: 'Shopping', text },
      // Gone from the list, and not yet from search.
      { noteId: 'gone', title: 'Gone', text },
    ];
    const { unlinked } = await loadBacklinks(notes, 'T', 'Garden plan', 'now');
    expect(unlinked.map((note) => note.id)).toEqual(['M']);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('count a link written before the note had its title (A2007)', async () => {
    const { notes, store } = setup();
    storeNote(store, 'T', 'Trip to Rome', 'Fly on Friday');
    storeNote(store, 'S', 'Weekly review', 'Pack for ', [{ noteId: null, target: 'trip to rome' }]);
    await notes.refreshLocal();
    const result = await loadBacklinks(notes, 'T', 'Trip to Rome');
    expect(result.linked.map((note) => note.id)).toEqual(['S']);
    expect(result.unlinked).toEqual([]);
  });

  it('show a block holding two links to the note once', () => {
    const ref = { noteId: 'T', target: 'Garden plan', heading: null, alias: null };
    const twice = {
      context: ['See ', ref, ' and ', { ...ref, heading: 'Soil' }],
      embed: false,
      heading: null,
    };
    const other = { context: ['Elsewhere ', ref], embed: false, heading: null };
    expect(distinct([twice, { ...twice, heading: 'Soil' }, other])).toEqual([twice, other]);
  });

  it('split snippets on their markers, and find no mention of a title without words', () => {
    expect(snippetParts('a\u0002b\u0003c\u0002d')).toEqual([
      { text: 'a', match: false },
      { text: 'b', match: true },
      { text: 'c', match: false },
      { text: 'd', match: true },
    ]);
    expect(localUnlinked([{ noteId: 'a', title: 'A', text: 'x' }], 't', '  ', [])).toEqual([]);
  });

  it('find no unlinked mention inside another link’s words', () => {
    const links = (target: string) => [
      { noteId: 'x', target, heading: null, alias: null, embed: false, context: [] },
    ];
    const texts = [
      { noteId: 'a', title: 'A', text: 'See Garden Plan for beds.' },
      { noteId: 'b', title: 'B', text: 'See Garden Plan for the garden.' },
    ];
    const local = [
      { id: 'a', links: links('Garden Plan') },
      { id: 'b', links: links('Garden Plan') },
    ];
    const found = localUnlinked(texts, 't', 'Garden', [], local);
    expect(found.map((note) => note.id)).toEqual(['b']);
    expect(found[0]!.snippet[1]).toEqual({ text: 'garden', match: true });
  });

  it('treats underscores as word characters when matching unlinked mentions (A1975)', () => {
    const texts = [
      { noteId: 'a', title: 'A', text: 'Use my_Plan and Plan_v2 in code.' },
      { noteId: 'b', title: 'B', text: 'Review Plan, then ship.' },
      { noteId: 'c', title: 'C', text: 'Refer to my_Plan directly.' },
    ];
    expect(localUnlinked(texts, 't', 'Plan', []).map((note) => note.id)).toEqual(['b']);
    expect(localUnlinked(texts, 't', 'my_Plan', []).map((note) => note.id)).toEqual(['a', 'c']);
  });
});

describe('when the Backlinks panel reloads', () => {
  const entry = (id: string, updatedAt: number, title = id) => ({
    id,
    title,
    excerpt: '',
    tags: [],
    updatedAt,
    unsynced: false,
  });

  it('keys other notes cheaply: typing here changes nothing, edits elsewhere do', () => {
    const list = [entry('me', 50), entry('a', 40), entry('b', 30)];
    const key = othersKey(list, 'me');
    expect(othersKey([entry('me', 60), entry('a', 40), entry('b', 30)], 'me')).toBe(key);
    expect(othersKey([entry('me', 50), entry('a', 45), entry('b', 30)], 'me')).not.toBe(key);
    expect(othersKey([entry('me', 50), entry('b', 30), entry('a', 20)], 'me')).not.toBe(key);
    expect(othersKey([entry('me', 50), entry('a', 40)], 'me')).not.toBe(key);
    expect(othersKey([...list, entry('c', 10)], 'me')).not.toBe(key);
  });
});

describe('aliases (PEN-365)', () => {
  const entry = (id: string, title: string, aliases?: unknown) => ({
    id,
    title,
    excerpt: '',
    updatedAt: 1,
    unsynced: false,
    tags: [],
    ...(aliases === undefined ? {} : { properties: { aliases } as never }),
  });

  it('offer a note by any of its other names in [[ completion, with the alias it matched', () => {
    const list = [
      entry('P', 'Penmoss Roadmap', ['PM Plan', 'Backlog']),
      entry('G', 'Garden plan'),
      entry('S', 'Soil', 'Dirt'),
    ];
    const notes = { list: () => list } as unknown as Notes;
    const { directory } = directoryFor(notes);
    expect(directory.search('back', 5)).toEqual([
      { id: 'P', title: 'Penmoss Roadmap', alias: 'Backlog' },
    ]);
    // An alias written as one text counts too; the title still matches by its own words.
    expect(directory.search('dirt', 5)).toEqual([{ id: 'S', title: 'Soil', alias: 'Dirt' }]);
    expect(directory.search('plan', 5).map((each) => [each.id, each.alias])).toEqual([
      ['P', 'PM Plan'],
      ['G', undefined],
    ]);
    // Nothing typed: no alias is shown.
    expect(directory.search('', 5).every((each) => each.alias === undefined)).toBe(true);
  });

  it('count a mention of an alias as an unlinked mention, the longest name first', () => {
    const texts = [
      { noteId: 'a', title: 'A', text: 'Read the PM plan today.' },
      { noteId: 'b', title: 'B', text: 'Nothing here about pm.' },
      { noteId: 'c', title: 'C', text: 'The Penmoss Roadmap moved.' },
    ];
    const found = localUnlinked(texts, 'P', ['Penmoss Roadmap', 'PM Plan'], []);
    expect(found.map((note) => note.id)).toEqual(['a', 'c']);
    expect(found[0]!.snippet.find((part) => part.match)?.text).toBe('PM plan');
  });
});
