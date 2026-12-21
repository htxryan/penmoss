/**
 * Mutations and row navigation for `BasePage` (PEN-269, PEN-409): inline cell saves, opening rows
 * in tabs, creating notes with the view's inferred folder & properties, and moving Board cards.
 */
import {
  type BaseDefinition,
  type BaseView,
  type Lane,
  laneKind,
  laneValue,
} from '@penmoss/core/bases';
import {
  type PropertySchema,
  type PropertyType,
  type PropertyValue,
  isChoiceType,
  optionValuesOf,
} from '@penmoss/core/properties';
import { folderByPath, newNotePlace, newNoteProperties } from '@penmoss/model/base-edit';
import { removeProperty, setProperty } from '@penmoss/model/properties';
import type { WorkspaceSnapshot } from '@penmoss/model/workspace';
import { moveNotes, useNoteList, useNotes } from '../notes';
import { navigate, notePath } from '../router';
import { usePaneGroup, useTabs } from '../tabs';
import { showToast } from '../toasts';
import { useWorkspace } from '../workspace';
import { fillNewNote } from './new-note';

export function useBaseActions({
  id,
  base,
  view,
  snapshot,
  schema,
}: {
  readonly id: string;
  readonly base: BaseDefinition;
  readonly view: BaseView | undefined;
  readonly snapshot: WorkspaceSnapshot;
  readonly schema: PropertySchema;
}) {
  const notes = useNotes();
  const workspace = useWorkspace();
  const list = useNoteList();
  const tabs = useTabs();
  const paneGroup = usePaneGroup();

  const saveCell = (noteId: string, name: string, value: PropertyValue, type: PropertyType) => {
    if (isChoiceType(type)) workspace.addPropertyOptions(name, optionValuesOf(value));
    notes
      .editNote(noteId, (noteDoc) =>
        setProperty(noteDoc, name, value, null, type === 'other' ? undefined : type),
      )
      .catch((error: unknown) =>
        showToast({
          text: `Couldn’t change ${name}: ${error instanceof Error ? error.message : String(error)}`,
          tone: 'error',
          testId: 'base-cell-error',
        }),
      );
  };

  const openRow = (noteId: string, where: 'here' | 'tab') => {
    if (where === 'tab' && tabs) tabs.open(notePath(noteId), false, paneGroup);
    else navigate(notePath(noteId));
  };

  const newNote = (
    extra: Readonly<Record<string, PropertyValue>> = {},
    folder?: { readonly id: string | null; readonly name: string },
  ) => {
    const place = folder
      ? { folderId: folder.id, name: folder.name, automatic: false }
      : newNotePlace(snapshot, base, view, id);
    const properties = newNoteProperties(base, view, extra);
    const noteId = notes.create(new Date(), { folderId: place.folderId });
    workspace.registerNote(noteId, place.folderId);
    if (Object.keys(properties).length) {
      void notes.editNote(noteId, (noteDoc) => fillNewNote(noteDoc, properties));
    }
    showToast({
      text: `New note in ${place.folderId === null ? place.name : `“${place.name}”`}`,
      tone: 'done',
      testId: 'base-new-note-toast',
    });
    if (tabs) tabs.open(notePath(noteId), false);
    else navigate(notePath(noteId));
  };

  // A Board's card moved to another lane: the lanes' property set (or removed, for the None
  // lane), or the note moved to the lane's folder.
  const moveCard = (fileId: string, lane: Lane) => {
    const by = view?.groupBy?.property;
    if (!by) return;
    const kind = laneKind(by);
    if (kind === 'folder') {
      const path = lane.key === null ? '' : String(lane.label);
      const folderId = path === '' ? null : (folderByPath(snapshot, path) ?? undefined);
      if (folderId === undefined) return;
      moveNotes(workspace, list, [fileId], folderId, { silentSuccess: true });
      return;
    }
    if (kind !== 'property') return;
    const name = by.startsWith('note.') ? by.slice(5) : by;
    const value = laneValue(lane.key);
    if (value === null) {
      void notes.editNote(fileId, (noteDoc) => removeProperty(noteDoc, name));
      return;
    }
    saveCell(fileId, name, value, schema[name]?.type ?? 'other');
  };

  const moveCards = (fileIds: readonly string[], lane: Lane) => {
    const by = view?.groupBy?.property;
    if (by && laneKind(by) === 'folder') {
      const path = lane.key === null ? '' : String(lane.label);
      const folderId = path === '' ? null : (folderByPath(snapshot, path) ?? undefined);
      if (folderId === undefined) return;
      moveNotes(workspace, list, fileIds, folderId, { silentSuccess: true });
      return;
    }
    for (const fileId of fileIds) moveCard(fileId, lane);
  };

  // New Note in a Board's lane: with the lane's value, or in the lane's folder.
  const newNoteIn = (lane: Lane) => {
    const by = view?.groupBy?.property;
    if (!by) return;
    if (laneKind(by) === 'folder') {
      const path = lane.key === null ? '' : String(lane.label);
      const folderId = path === '' ? null : folderByPath(snapshot, path);
      if (folderId === undefined) return;
      newNote({}, { id: folderId, name: path === '' ? 'the top level' : path.split('/').at(-1)! });
      return;
    }
    const value = laneValue(lane.key);
    const name = by.startsWith('note.') ? by.slice(5) : by;
    newNote(value === null ? {} : { [name]: value });
  };

  const openInTab = (fileId: string) => {
    if (tabs) tabs.open(notePath(fileId), false);
    else navigate(notePath(fileId));
  };

  return { saveCell, openRow, openInTab, newNote, moveCard, moveCards, newNoteIn };
}
