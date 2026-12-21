/**
 * Unit tests for web templates & plugin template filling (PEN-409):
 * `templateFolderOf`, `listTemplates`, `folderTemplateFor` (nearest-ancestor
 * inheritance), `newNoteFromTemplate` (placeholders, wikilink resolution, cursor),
 * `templateToInsert` (metadata merge + body JSON), and `fillWithPlugins`.
 */
import { emptyBase } from '@penmoss/core/bases';
import { folderTemplateSetting, TEMPLATE_FOLDER_SETTING } from '@penmoss/core/templates';
import { readTitle, setTitle } from '@penmoss/model/note';
import { readProperty, setProperty } from '@penmoss/model/properties';
import { frontmatterTags, setFrontmatterTag } from '@penmoss/model/tags';
import { CURSOR_MARK, templateBody, writeBody } from '@penmoss/model/templates';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import { describe, expect, it, vi } from 'vitest';
import type { GitSource } from '../../src/sources';
import {
  folderTemplateFor,
  listTemplates,
  newNoteFromTemplate,
  templateFolderOf,
  templateToInsert,
} from '../../src/templates/templates';
import { fillWithPlugins } from '../../src/templates/plugin-templates';
import { TEST_NOTEBOOK, testNotes, testWorkspace } from './support/local-sources';
import { memoryNotes } from './support/memory-notes';

async function makeSource() {
  const store = memoryNotes();
  const notes = testNotes(store);
  const workspace = testWorkspace(store);
  await notes.start();
  await workspace.start();
  const source = { id: TEST_NOTEBOOK, notes, workspace } as unknown as GitSource;
  return {
    source,
    notes,
    workspace,
    cleanup: () => {
      notes.stop();
      workspace.stop();
    },
  };
}

describe('templates', () => {
  it('resolves templateFolderOf and lists only valid template notes sorted cleanly', async () => {
    const { source, notes, workspace, cleanup } = await makeSource();
    try {
      expect(templateFolderOf(source)).toBeNull();
      expect(listTemplates(source)).toEqual([]);

      const templatesFolder = workspace.createFolder('Templates', null);
      workspace.setSetting(TEMPLATE_FOLDER_SETTING, templatesFolder);
      expect(templateFolderOf(source)).toBe(templatesFolder);

      const meetingId = notes.create(new Date(100), {
        folderId: templatesFolder,
        title: 'Meeting',
      });
      workspace.registerNote(meetingId, templatesFolder);
      const untitledId = notes.create(new Date(200), { folderId: templatesFolder, title: '' });
      workspace.registerNote(untitledId, templatesFolder);
      const baseId = notes.create(new Date(300), {
        folderId: templatesFolder,
        title: 'Views',
        base: emptyBase('v1'),
      });
      workspace.registerNote(baseId, templatesFolder);

      const listed = listTemplates(source);
      expect(listed.map((t) => ({ id: t.id, title: t.title }))).toEqual([
        { id: meetingId, title: 'Meeting' },
        { id: untitledId, title: 'Untitled' },
      ]);

      // Deleted Templates folder returns null and empty list.
      workspace.deleteFolder(templatesFolder);
      expect(templateFolderOf(source)).toBeNull();
      expect(listTemplates(source)).toEqual([]);
    } finally {
      cleanup();
    }
  });

  it('inherits folderTemplateFor from nearest ancestor and ignores moved-out templates', async () => {
    const { source, notes, workspace, cleanup } = await makeSource();
    try {
      const templatesFolder = workspace.createFolder('Templates', null);
      const projects = workspace.createFolder('Projects', null);
      const child = workspace.createFolder('Q4', projects);
      workspace.setSetting(TEMPLATE_FOLDER_SETTING, templatesFolder);

      const tplId = notes.create(new Date(100), {
        folderId: templatesFolder,
        title: 'Project Brief',
      });
      workspace.registerNote(tplId, templatesFolder);
      workspace.setSetting(folderTemplateSetting(projects), tplId);

      expect(folderTemplateFor(source, projects)).toBe(tplId);
      expect(folderTemplateFor(source, child)).toBe(tplId);
      expect(folderTemplateFor(source, null)).toBeNull();

      // Moving the template out of Templates invalidates the folder template assignment.
      workspace.apply({
        type: 'move',
        item: { kind: 'note', id: tplId },
        parentId: projects,
        position: 'a0',
        respace: [],
      });
      expect(folderTemplateFor(source, child)).toBeNull();
    } finally {
      cleanup();
    }
  });

  it('creates a note from template with filled placeholders, wikilinks, tags, properties, and cursor', async () => {
    const { source, notes, workspace, cleanup } = await makeSource();
    try {
      const templatesFolder = workspace.createFolder('Templates', null);
      const workFolder = workspace.createFolder('Work', null);
      workspace.setSetting(TEMPLATE_FOLDER_SETTING, templatesFolder);
      workspace.setSetting('timeZone', 'UTC');

      // Target note for unambiguous wikilink resolution.
      const targetId = notes.create(new Date(10), { folderId: workFolder, title: 'Roadmap' });
      workspace.registerNote(targetId, workFolder);

      const tplId = notes.create(new Date(20), {
        folderId: templatesFolder,
        title: 'Standup {{date}}',
      });
      workspace.registerNote(tplId, templatesFolder);
      const noLinks = { resolve: () => null, linkText: () => null };
      await notes.editNote(tplId, (doc) => {
        setTitle(doc, 'Standup {{date}}');
        setFrontmatterTag(doc, 'standup', true);
        setProperty(doc, 'status', 'open');
        writeBody(doc, templateBody(`See [[Roadmap]]\n${CURSOR_MARK}Next up`, noLinks)!);
      });

      const template = listTemplates(source).find((t) => t.id === tplId)!;
      const ask = vi.fn(() => Promise.resolve(null));
      const made = await newNoteFromTemplate(source, template, workFolder, ask);
      expect(made).not.toBeNull();
      expect(made!.cursor).not.toBeNull();

      const state = await notes.stateOf(made!.id);
      const replica = createYjs14Replica();
      try {
        replica.applyUpdate(state!);
        expect(readTitle(replica.doc)).toMatch(/^Standup \d{4}-\d{2}-\d{2}$/);
        expect(frontmatterTags(replica.doc)).toContain('standup');
        expect(readProperty(replica.doc, 'status')).toBe('open');
        expect(
          replica.links().map((link) => ({ noteId: link.noteId, target: link.target })),
        ).toContainEqual({ noteId: targetId, target: 'Roadmap' });
      } finally {
        replica.destroy();
      }
      expect(workspace.getState().snapshot.notes.find((n) => n.id === made!.id)?.folderId).toBe(
        workFolder,
      );
    } finally {
      cleanup();
    }
  });

  it('inserts template metadata and body JSON into an existing note', async () => {
    const { source, notes, workspace, cleanup } = await makeSource();
    try {
      const templatesFolder = workspace.createFolder('Templates', null);
      workspace.setSetting(TEMPLATE_FOLDER_SETTING, templatesFolder);

      const tplId = notes.create(new Date(20), { folderId: templatesFolder, title: 'Checklist' });
      workspace.registerNote(tplId, templatesFolder);
      const noLinks = { resolve: () => null, linkText: () => null };
      await notes.editNote(tplId, (doc) => {
        setFrontmatterTag(doc, 'review', true);
        setProperty(doc, 'priority', 'high');
        writeBody(doc, templateBody('For {{title}}: verify checks.', noLinks)!);
      });

      const noteId = notes.create(new Date(30), { folderId: null, title: 'Release' });
      workspace.registerNote(noteId, null);

      const template = listTemplates(source)[0]!;
      const inserted = await templateToInsert(source, template, noteId, () =>
        Promise.resolve(null),
      );
      expect(inserted).not.toBeNull();
      expect(JSON.stringify(inserted!.body)).toContain('For Release: verify checks.');

      const state = await notes.stateOf(noteId);
      const replica = createYjs14Replica();
      try {
        replica.applyUpdate(state!);
        expect(frontmatterTags(replica.doc)).toContain('review');
        expect(readProperty(replica.doc, 'priority')).toBe('high');
      } finally {
        replica.destroy();
      }
    } finally {
      cleanup();
    }
  });

  it('passes markdown through fillWithPlugins when no template plugins are enabled', async () => {
    const { source, cleanup } = await makeSource();
    try {
      const filled = await fillWithPlugins(
        source,
        { markdown: '# Hello', title: 'Hello', folder: '' },
        () => Promise.resolve(null),
      );
      expect(filled).toEqual({ markdown: '# Hello' });
    } finally {
      cleanup();
    }
  });
});
