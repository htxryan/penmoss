/**
 * New Base, wherever it is chosen (PEN-274): Guided New Base's steps, or, with Settings → Note →
 * Guided New Base off, the blank base at once (PEN-27, B2). The notebook's ⋯ menu, a folder's
 * New Base Here… and the `base.new` command all start here, so they say and do the same.
 */
import { guidedNewBaseOf } from '@penmoss/core/settings';
import { useCallback } from 'react';
import { newBase } from '../notes/new-base';
import type { Notes } from '../notes/service';
import { useAppSettings } from '../sources/hooks';
import type { Source } from '../sources/registry';
import type { Workspace } from '../workspace/service';
import { newBaseRequest } from './new-base-request';

export interface StartNewBase {
  /** Whether New Base opens the steps: its menu items end in … then. */
  readonly guided: boolean;
  /** New Base in `folderId` (null: the top level) of the notebook whose notes and tree these are. */
  readonly start: (
    source: Source | null,
    notes: Notes,
    workspace: Workspace,
    folderId: string | null,
  ) => void;
}

export function useStartNewBase(): StartNewBase {
  const { settings } = useAppSettings();
  const guided = guidedNewBaseOf(settings);
  const start = useCallback(
    (source: Source | null, notes: Notes, workspace: Workspace, folderId: string | null) => {
      if (guided) newBaseRequest.set({ source, folderId });
      else newBase(notes, workspace, folderId);
    },
    [guided],
  );
  return { guided, start };
}
