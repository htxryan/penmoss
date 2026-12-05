/**
 * Adding to a section or a note that ends in a list (#347): a new item joins the list it lands
 * beside, and the old items stay as written, rather than starting a second list that the
 * serializer must mark with the other bullet (`*`) to keep apart.
 */
import { parseMarkdown } from '@penmoss/core';
import { setBody } from '@penmoss/model/history';
import { pmnodeToDelta } from '@y/prosemirror';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { applyPlan, planEdit, type EditOp } from '../src/edit-engine';
import { bodyMarkdown } from '../src/markdown';

const links = { resolve: () => null, linkText: () => null };

function noteOf(markdown: string): Y.Doc {
  const doc = new Y.Doc();
  setBody(doc, pmnodeToDelta(parseMarkdown(markdown, { links }).doc));
  return doc;
}

function edited(markdown: string, op: EditOp): string {
  const doc = noteOf(markdown);
  const plan = planEdit(doc, op, links);
  if (!plan.ok) throw new Error(plan.message);
  doc.transact(() => applyPlan(doc, plan));
  return bodyMarkdown(doc);
}

const DAY =
  '## 2026-12-04\n\n- **First idea:** text.\n- **Second idea:** text.\n\n## Later\n\nMore.\n';

describe('a new item joins the list beside it (#347)', () => {
  it('prepend puts it at the start of the section’s list', () => {
    expect(
      edited(DAY, {
        op: 'section',
        heading: '2026-12-04',
        mode: 'prepend',
        markdown: '- **New idea:** text.\n',
      }),
    ).toBe(
      '## 2026-12-04\n\n- **New idea:** text.\n- **First idea:** text.\n- **Second idea:** text.\n\n## Later\n\nMore.\n',
    );
  });

  it('append puts it at the end of the section’s list', () => {
    expect(
      edited(DAY, {
        op: 'section',
        heading: '2026-12-04',
        mode: 'append',
        markdown: '- **New idea:** text.\n',
      }),
    ).toBe(
      '## 2026-12-04\n\n- **First idea:** text.\n- **Second idea:** text.\n- **New idea:** text.\n\n## Later\n\nMore.\n',
    );
  });

  it('append under a heading, and at the end of a note, do the same', () => {
    expect(edited(DAY, { op: 'append', heading: '2026-12-04', markdown: '- New\n' })).toContain(
      '- **Second idea:** text.\n- New\n\n## Later',
    );
    expect(edited('Intro\n\n- One\n- Two\n', { op: 'append', markdown: '- Three\n' })).toBe(
      'Intro\n\n- One\n- Two\n- Three\n',
    );
  });

  it('a numbered list keeps counting, a checklist keeps its boxes, other blocks stay apart', () => {
    expect(
      edited('## Steps\n\n1. One\n2. Two\n', {
        op: 'section',
        heading: 'Steps',
        mode: 'append',
        markdown: '1. Three\n',
      }),
    ).toBe('## Steps\n\n1. One\n2. Two\n3. Three\n');
    expect(
      edited('## Todo\n\n- [ ] A\n- [x] B\n', {
        op: 'section',
        heading: 'Todo',
        mode: 'prepend',
        markdown: '- [ ] New\n',
      }),
    ).toBe('## Todo\n\n- [ ] New\n- [ ] A\n- [x] B\n');
    // A checklist item doesn't join a bullet list, nor a paragraph a list.
    expect(
      edited('## Mixed\n\n- One\n', {
        op: 'section',
        heading: 'Mixed',
        mode: 'append',
        markdown: '- [ ] Task\n',
      }),
    ).toBe('## Mixed\n\n- One\n\n* [ ] Task\n');
    expect(
      edited('## Mixed\n\n- One\n', {
        op: 'section',
        heading: 'Mixed',
        mode: 'append',
        markdown: 'A line.\n',
      }),
    ).toBe('## Mixed\n\n- One\n\nA line.\n');
  });
});
