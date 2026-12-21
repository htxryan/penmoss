// The UI audit's Title Case rule (@penmoss/core/title-case; A938, A1645): `task scripts:test`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { auditTitleCase, isTitleLike } from '../packages/core/src/ui-data/title-case.ts';

describe("the app's Title Case", () => {
  it('passes labels in Title Case', () => {
    for (const label of [
      'Share How You Use Penmoss?',
      "Don't Share",
      'Move to Folder',
      'Keep at Most',
      'Attach Logs from the Last',
      'Sign In with GitHub',
      'Sign In Again',
      'Back Up Now',
      'Delete 27 Events?',
      'Delete #tag?',
      'Reset My Analytics ID',
      'Move To…',
      'The penmoss Command',
      'Waiting to Send',
    ])
      assert.equal(auditTitleCase(label), null, label);
  });

  it('finds a label out of Title Case, and says how it should read', () => {
    for (const [label, fixed] of [
      ['Share usage data', 'Share Usage Data'],
      ['Delete your shared data?', 'Delete Your Shared Data?'],
      ['Analytics Id', 'Analytics ID'],
      ['Captured context', 'Captured Context'],
      ['Consent answered', 'Consent Answered'],
      ['What is recorded', 'What Is Recorded'],
      ['Open in new window', 'Open in New Window'],
      ['What to look for', 'What to Look For'],
      ['Waiting to send', 'Waiting to Send'],
      ['Top 25 commands', 'Top 25 Commands'],
      ['Move to…', 'Move To…'],
    ])
      assert.equal(auditTitleCase(label)?.suggestion, fixed, label);
  });

  it('leaves sentences, hints and long labels to sentence case', () => {
    assert.equal(isTitleLike('Penmoss keeps this on your Mac.'), false);
    assert.equal(isTitleLike('Keeps it here. Sends nothing'), false);
    assert.equal(
      isTitleLike('How long and how much Penmoss keeps on this Mac, and when it goes away'),
      false,
    );
    assert.equal(auditTitleCase('Sent only with your consent.'), null);
  });

  it('reads a template’s token and a measure’s unit as data, not words (PEN-204)', () => {
    assert.equal(auditTitleCase('{{title}}'), null);
    assert.equal(auditTitleCase('Insert {{tags}}'), null);
    assert.equal(auditTitleCase('The Theme’s (52 rem)'), null);
    assert.equal(auditTitleCase('Width 40 px'), null);
    assert.equal(auditTitleCase('the {{title}}')?.suggestion, 'The {{title}}');
  });
});
