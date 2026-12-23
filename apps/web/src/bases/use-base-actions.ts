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
import type { WorkspaceSnapshot } from '@penmoss/model/workspace';
import type { RefObject } from 'react';
import { moveNotes, useNoteList, useNotes } from '../notes';
import { navigate, notePath } from '../router';
import { usePaneGroup, useTabs } from '../tabs';
import { showToast } from '../toasts';
import { useWorkspace } from '../workspace';
import { type CellChange, useCellHistory } from './cell-history';
import { fillNewNote } from './new-note';

export function useBaseActions({
  id,
  base,
  view,
  snapshot,
  schema,
  page,
}: {
  readonly id: string;
  readonly base: BaseDefinition;
  readonly view: BaseView | undefined;
  readonly snapshot: WorkspaceSnapshot;
  readonly schema: PropertySchema;
  /** The base's page, whose ⌘Z undoes what was changed in it. */
  readonly page: RefObject<HTMLElement | null>;
}) {
  const notes = useNotes();
  const workspace = useWorkspace();
  const list = useNoteList();
  const tabs = useTabs();
  const paneGroup = usePaneGroup();

  const failed = (what: string) => (error: unknown) =>
    showToast({
      text: `Couldn’t change ${what}: ${error instanceof Error ? error.message : String(error)}`,
      tone: 'error',
      testId: 'base-cell-error',
    });
  const history = useCellHistory(notes, page, failed('it back'));
  const change = (changes: readonly CellChange[]) => {
    for (const { name, value, type } of changes) {
      if (value !== undefined && isChoiceType(type))
        workspace.addPropertyOptions(name, optionValuesOf(value));
    }
    if (changes.length > 0) history.change(notes, changes).catch(failed(changes[0]!.name));
  };
  const saveCell = (noteId: string, name: string, value: PropertyValue, type: PropertyType) =>
    change([{ noteId, name, value, type }]);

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

  // Cards moved to another lane: the lanes' property set (or removed, for the None lane), or the
  // notes moved to the lane's folder.
  const moveCards = (fileIds: readonly string[], lane: Lane) => {
    const by = view?.groupBy?.property;
    if (!by) return;
    const kind = laneKind(by);
    if (kind === 'folder') {
      const path = lane.key === null ? '' : String(lane.label);
      const folderId = path === '' ? null : (folderByPath(snapshot, path) ?? undefined);
      if (folderId === undefined) return;
      moveNotes(workspace, list, fileIds, folderId, { silentSuccess: true });
      return;
    }
    if (kind !== 'property') return;
    const name = by.startsWith('note.') ? by.slice(5) : by;
    const value = laneValue(lane.key) ?? undefined;
    change(fileIds.map((noteId) => ({ noteId, name, value, type: schema[name]?.type ?? 'other' })));
  };
  const moveCard = (fileId: string, lane: Lane) => moveCards([fileId], lane);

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
