import { buildTree } from '@penmoss/core/workspace';
import { describe, expect, it } from 'vitest';

import { freeName } from '../../src/workspace/folder-clash';
import { nameClash, notesInTreeOrder, planDrop } from '../../src/workspace/model';

const folder = (id: string, name: string, parentId: string | null, position = 'a0') => ({
  id,
  name,
  parentId,
  position,
  sortMode: 'alpha' as const,
});
const note = (id: string, folderId: string | null, position = 'a0') => ({
  id,
  folderId,
  position,
  title: id,
  updatedAt: 0,
});

const tree = buildTree(
  [
    folder('projects', 'Projects', null, 'a0'),
    folder('archive', 'Archive', null, 'a1'),
    folder('old-projects', 'projects', 'archive'),
    folder('notes', 'Notes', 'archive', 'a1'),
  ],
  [note('n2', 'projects', 'a1'), note('n1', 'projects', 'a0'), note('n3', null)],
  'alpha',
);

describe('nameClash (PEN-311 item 10)', () => {
  it('finds a folder of the same name, case aside, where a folder would move', () => {
    const plan = planDrop(tree, { kind: 'folder', id: 'old-projects' }, { kind: 'root' });
    expect(nameClash(tree, plan)?.id).toBe('projects');
  });

  it('finds none for a free name, or for a note', () => {
    expect(
      nameClash(tree, planDrop(tree, { kind: 'folder', id: 'notes' }, { kind: 'root' })),
    ).toBeNull();
    expect(
      nameClash(
        tree,
        planDrop(
          tree,
          { kind: 'note', id: 'n3' },
          { kind: 'folder', id: 'archive', zone: 'inside' },
        ),
      ),
    ).toBeNull();
  });
});

describe('freeName', () => {
  it('numbers the name past those taken', () => {
    expect(freeName('Projects', ['Projects', 'projects 2', 'Archive'])).toBe('Projects 3');
  });
});

describe('notesInTreeOrder (PEN-311 item 9)', () => {
  it('orders a selection as the tree shows it', () => {
    expect(notesInTreeOrder(tree, ['n3', 'n2', 'n1'])).toEqual(['n1', 'n2', 'n3']);
  });
});
