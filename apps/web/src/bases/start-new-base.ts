/**
 * New Base, wherever it is chosen (PEN-274): Guided New Base's steps, or, with Settings → Note →
 * Guided New Base off, the blank base at once (PEN-27, B2). The notebook's ⋯ menu, a folder's
 * New Base Here… and the `base.new` command all start here, so they say and do the same.
 */
import { guidedNewBaseOf } from '@penmoss/core/settings';
import { useCallback } from 'react';
import { openOverlay } from '../commands';
import { newBase, type Notes } from '../notes';
import { type GitSource, useAppSettings } from '../sources';
import type { Workspace } from '../workspace';

export interface StartNewBase {
  /** Whether New Base opens the steps: its menu items end in … then. */
  readonly guided: boolean;
  /** New Base in `folderId` (null: the top level) of the notebook whose notes and tree these are. */
  readonly start: (
    source: GitSource | null,
    notes: Notes,
    workspace: Workspace,
    folderId: string | null,
  ) => void;
}

export function useStartNewBase(): StartNewBase {
  const { settings } = useAppSettings();
  const guided = guidedNewBaseOf(settings);
  const start = useCallback(
    (source: GitSource | null, notes: Notes, workspace: Workspace, folderId: string | null) => {
      if (guided) openOverlay({ kind: 'newBase', ask: { source, folderId } });
      else newBase(notes, workspace, folderId);
    },
    [guided],
  );
  return { guided, start };
}
