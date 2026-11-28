import { NoteDirectory } from '../../../src/notes/directory';
import type { Notes } from '../../../src/notes/service';
import type { Workspace } from '../../../src/workspace/service';

/** A git notebook's note directory, as a test's GitSource takes it: no folders, no navigation. */
export const directory = (notes: Notes, workspace: Workspace) =>
  new NoteDirectory({
    notes,
    folderOf: () => null,
    folderName: () => null,
    register: (id, folderId) => workspace.registerNote(id, folderId),
    navigate: () => undefined,
  });
