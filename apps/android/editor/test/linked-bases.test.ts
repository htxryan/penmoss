/**
 * A plugin's layout in a note on the phone (PEN-375 B6): the page keeps the embed's place and
 * tells the app where it is and what it shows, so the app can lay the plugin's own page over it;
 * when the embed goes the app is told, and a layout the app can't show says why in its place.
 */
import type { ShownBaseEmbed } from '@penmoss/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { LinkedBases } from '../src/linked-bases';
import type { FromEditor } from '../src/protocol';

const NOTE = '01JD2Z7Q8R4T6Y8W0E2R4T6YB1';
const BASE = '01JD2Z7Q8R4T6Y8W0E2R4T6YB4';

const embed = (rows: number) =>
  ({
    kind: 'ok',
    baseId: BASE,
    view: { id: 'v1', type: 'map', name: 'Map', settings: {} },
    layout: { rows: Array.from({ length: rows }, (_, i) => ({ id: `r${i}` })) },
  }) as unknown as ShownBaseEmbed;

afterEach(() => document.body.replaceChildren());

describe('a plugin layout drawn by the app over its embed (PEN-375 B6)', () => {
  it('says where the embed sits and what it shows, again as either changes, and when it goes', () => {
    const sent: FromEditor[] = [];
    const bases = new LinkedBases((message) => sent.push(message));
    const box = document.createElement('div');
    document.body.append(box);
    box.getBoundingClientRect = () => ({ left: 16, top: 420, width: 360, height: 400 }) as DOMRect;

    const mount = bases.services(NOTE).mountLayout!(box, embed(2))!;
    expect(sent).toEqual([
      {
        v: 1,
        type: 'baseLayout',
        noteId: NOTE,
        id: 1,
        viewType: 'map',
        baseId: BASE,
        state: { rows: [{ id: 'r0' }, { id: 'r1' }] },
        box: { x: 16, y: 420, width: 360, height: 400 },
      },
    ]);

    mount.update(embed(3));
    expect(sent.at(-1)).toMatchObject({ type: 'baseLayout', id: 1, state: { rows: [{}, {}, {}] } });

    mount.dispose();
    expect(sent.at(-1)).toEqual({ v: 1, type: 'baseLayoutGone', noteId: NOTE, id: 1 });
    mount.dispose();
    expect(sent.filter((message) => message.type === 'baseLayoutGone')).toHaveLength(1);
  });

  it('says in its place why the app could not show it', () => {
    const bases = new LinkedBases(() => undefined);
    const box = document.createElement('div');
    box.style.height = '400px';
    document.body.append(box);
    bases.services(NOTE).mountLayout!(box, embed(1));
    bases.layoutFailed(1, 'This layout shows in the base. Open Base to see it.');
    expect(box.textContent).toBe('This layout shows in the base. Open Base to see it.');
    expect(box.style.height).toBe('');
    // Another id, or one already gone, changes nothing.
    bases.layoutFailed(7, 'Nope.');
    expect(box.textContent).not.toContain('Nope');
  });
});
