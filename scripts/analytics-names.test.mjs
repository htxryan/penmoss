import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  analyticsNameProblems,
  namesIn,
  settingProblems,
  trackedControlOff,
} from './analytics-names.mjs';

/** @param {{ name: string }[]} uses */
const names = (uses) => uses.map((use) => use.name);

describe('analytics-names', () => {
  it('reads an id however a control is given it', () => {
    const text = [
      "const a = <button data-event={on ? 'x.on' : 'x.off'} />;",
      'const b = <button data-event="x.plain" />;',
      "button.setAttribute('data-event', 'x.attribute');",
      "button.dataset['event'] = 'x.key';",
      "button.dataset.event = 'x.property';",
      "const c = h('button', { 'data-event': 'x.object' });",
      "const spec = { event: 'x.spec' };",
      "const d = useTrackedDialog(open ? 'one' : 'two');",
    ].join('\n');
    const found = namesIn('a.tsx', text);
    assert.deepEqual(names(found.events), [
      'x.on',
      'x.off',
      'x.plain',
      'x.attribute',
      'x.key',
      'x.property',
      'x.object',
      'x.spec',
    ]);
    assert.equal(found.events[2]?.where, 'a.tsx:2');
    assert.deepEqual(names(found.dialogs), ['one', 'two']);
    assert.deepEqual(found.unresolved, []);
  });

  it('says which id it could not tell; the editor may take one from a spec', () => {
    assert.deepEqual(namesIn('a.ts', 'el.dataset.event = made(id);').unresolved, [
      'made(id) (a.ts:1)',
    ]);
    assert.equal(namesIn('a.ts', 'el.dataset.event = action.event;').unresolved.length, 1);
    assert.deepEqual(namesIn('a.ts', 'el.dataset.event = action.event;', true).unresolved, []);
  });

  it('finds the comments that turn tracked-control off, by name or with every rule', () => {
    const text = [
      '// eslint-disable-next-line penmoss/tracked-control',
      '/* eslint-disable */',
      '// eslint-disable-next-line no-console -- it logs',
      '// eslint-disable-line',
    ].join('\n');
    assert.deepEqual(trackedControlOff(text), [1, 2, 4]);
  });

  it('wants every catalogued setting recorded, and its lists of exceptions kept true', () => {
    const problems = settingProblems(
      ['theme.id', 'git.wifiOnly'],
      new Set(['git.wifiOnly']),
      new Set(),
    );
    assert.ok(problems.some((each) => each.includes('theme.id has no recorder')));
    assert.ok(problems.some((each) => each.includes('stale NOT_ON_THE_MAC entry: git.wifiOnly')));
    assert.ok(problems.some((each) => each.includes('no longer records updates.auto')));
  });

  it('passes on the repository', () => {
    assert.deepEqual(analyticsNameProblems(fileURLToPath(new URL('..', import.meta.url))), []);
  });
});
