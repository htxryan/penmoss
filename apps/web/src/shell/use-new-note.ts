import { useCallback, useRef } from 'react';
import { appPath } from '../address';
import { useCommand, useCommands } from '../commands/hooks';
import { useNotes } from '../notes/hooks';
import { useStartNewBase } from '../bases/start-new-base';
import { isKeyRepeat, isRepeatedNewNote, type LastCreated } from '../notes/new-note';
import { navigate, notePath, openPath, parseRoute } from '../router';
import { useSourcesRegistry } from '../sources/hooks';
import type { Source } from '../sources/registry';
import { PAGES_ID } from '@penmoss/plugins';
import { newItemRequest } from '../plugins/new-item-request';
import { usePluginRegistry } from '../plugins/use-plugins';
import { randomNoteOf } from '../composer/random-note';
import { templateRequest } from '../templates/template-request';
import { folderTemplateFor } from '../templates/templates';
import { choosesFolderTemplates } from '../templates/plugin-templates';
import { showToast } from '../toasts/toasts';

/**
 * New Note (`note.new`: ⌘⌥N on a Mac, Alt+N elsewhere, by default; T20 registry, A90): a note in
 * `source`'s `folder`, opened on screen or, from New Tab's picker, in a new tab (A1594). A double
 * click, double tap or held key makes one note, not several (T39).
 */
export function useNewNote(source: Source, folder: string | null) {
  const notes = useNotes();
  const commands = useCommands();
  const sourcesRegistry = useSourcesRegistry();
  const lastCreated = useRef<LastCreated | null>(null);
  const newBases = useStartNewBase();
  const createNote = useCallback(
    (newTab?: 'background' | 'foreground') => {
      // The address now, not this render's: the second click can come before React renders.
      const open = parseRoute(appPath());
      const openNote =
        open.name === 'note'
          ? {
              id: open.id,
              // From the source that holds it (A826).
              title:
                (sourcesRegistry.sourceOfNote(open.id)?.notes ?? notes)
                  .list()
                  .find((entry) => entry.id === open.id)?.title ?? '',
            }
          : null;
      if (isRepeatedNewNote(lastCreated.current, openNote, Date.now())) {
        // The repeated click focused the button: give the title its focus back, so typing
        // still names the note. Before the note view mounts, its own title focus does this.
        commands.run('note.focusTitle');
        return;
      }
      const id = source.notes.create(new Date(), { folderId: folder });
      lastCreated.current = { id, at: Date.now() };
      source.workspace.registerNote(id, folder);
      if (newTab) openPath(notePath(id), newTab);
      else navigate(notePath(id));
    },
    [notes, sourcesRegistry, source, folder, commands],
  );
  // A folder's template (PEN-363, Templater): asked of the plugin first, so the note starts from it.
  const choosing = useRef(false);
  useCommand('note.new', (context) => {
    if (isKeyRepeat(context) || choosing.current) return;
    if (!choosesFolderTemplates(source)) {
      createNote(context.newTab);
      return;
    }
    choosing.current = true;
    void folderTemplateFor(source, folder)
      .catch(() => null)
      .then((templateId) => {
        choosing.current = false;
        if (templateId) templateRequest.set({ mode: 'new', source, folderId: folder, templateId });
        else createNote(context.newTab);
      });
  });
  // New Note from Template… (PEN-363): the picker, then the note in the same folder.
  useCommand('note.newFromTemplate', (context) => {
    if (!isKeyRepeat(context)) templateRequest.set({ mode: 'new', source, folderId: folder });
  });
  // Open Random Note (PEN-373): any note of the notebook but the one open.
  useCommand('note.random', () => {
    const open = parseRoute(appPath());
    const id = randomNoteOf(source, { except: open.name === 'note' ? open.id : null });
    if (id) navigate(notePath(id));
    else showToast({ text: 'No other note to open.', tone: 'error', testId: 'random-none' });
  });
  // New Base (PEN-27): in the same folder, filtered to it; Guided New Base's steps first (PEN-274).
  useCommand('base.new', (context) => {
    if (!isKeyRepeat(context)) newBases.start(source, source.notes, source.workspace, folder);
  });
  // New Page… (PEN-297): Pages' kind, in the same folder, while Pages is on in this notebook.
  const registry = usePluginRegistry(source.id);
  const pages = registry.get(PAGES_ID);
  const pageKind =
    pages?.status === 'on' ? pages.manifest.kinds.find((k) => k.id === 'page') : undefined;
  useCommand(
    'page.new',
    (context) => {
      if (isKeyRepeat(context) || !pageKind) return;
      newItemRequest.set({ source, folderId: folder, pluginId: PAGES_ID, kind: pageKind });
    },
    () => pageKind !== undefined,
  );
}
