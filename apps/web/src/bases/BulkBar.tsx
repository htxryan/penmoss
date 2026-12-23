/**
 * Floating bottom bulk action bar for Bases multi-select (PEN-352):
 * Set/Clear/Add/Remove any property (with single-click Undo toast), Add/Remove Tags (reusing
 * TagNotesDialog), Move to Folder (reusing FolderPicker), and Move to Trash (ConfirmDialog +
 * the app's Undo toast).
 */
import {
  BULK_PROPERTY_COPY,
  type BaseProperty,
  type BulkPropertyOp,
  bulkPropertySummary,
  computeBulkPropertyValue,
} from '@penmoss/core/bases';
import {
  type PropertySchema,
  type PropertyType,
  type PropertyValue,
  isChoiceType,
  optionValuesOf,
} from '@penmoss/core/properties';
import { counted } from '@penmoss/core/words';
import { readProperty, removeProperty, setProperty } from '@penmoss/model/properties';
import { Icon } from '@penmoss/ui/icons';
import { useEffect, useMemo, useState } from 'react';
import { moveNotes, tagNotes, trashNotes, useNoteList, useNotes } from '../notes';
import { ConfirmDialog, Menu, MenuItem } from '../shell';
import { TagNotesDialog, type TagNotesTarget } from '../tags';
import { ActionToast, showToast, ToastSlot, useHeldTimeout } from '../toasts';
import { folderChoices, FolderPicker, useFolderTree, useWorkspace } from '../workspace';
import { BulkPropertyDialog } from './BulkPropertyDialog';

interface BulkUndoRecord {
  readonly label: string;
  readonly property: string;
  readonly type: PropertyType;
  readonly prior: ReadonlyArray<{
    readonly id: string;
    readonly value: PropertyValue | undefined;
  }>;
}

const UNDO_MS = 8000;

/** Keeps the bar's height in `--bx-bulkbar-height` while it shows, so toasts stay above it. */
function useBarHeight(bar: HTMLElement | null): void {
  useEffect(() => {
    if (!bar) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(() =>
      root.setProperty('--bx-bulkbar-height', `${bar.offsetHeight}px`),
    );
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.removeProperty('--bx-bulkbar-height');
    };
  }, [bar]);
}

export function BulkBar({
  activeId,
  selectedIds,
  properties,
  schema,
  titleOf,
  onClear,
}: {
  readonly activeId?: string | null;
  readonly selectedIds: readonly string[];
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  readonly titleOf: (id: string) => string;
  readonly onClear: () => void;
}) {
  const notes = useNotes();
  const workspace = useWorkspace();
  const list = useNoteList();
  const [editingProp, setEditingProp] = useState(false);
  const [tagTarget, setTagTarget] = useState<TagNotesTarget | null>(null);
  const [moving, setMoving] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [undoRecord, setUndoRecord] = useState<BulkUndoRecord | null>(null);
  const tree = useFolderTree(moving)?.tree ?? null;
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  useBarHeight(bar);

  const noteTagsById = useMemo(() => new Map(list.map((entry) => [entry.id, entry.tags])), [list]);
  const allNoteTags = useMemo(() => list.map((entry) => entry.tags), [list]);

  const applyProperty = async (
    name: string,
    type: PropertyType,
    op: BulkPropertyOp,
    value: PropertyValue | undefined,
  ) => {
    const ids = [...selectedIds];
    if (isChoiceType(type) && value !== undefined && (op === 'set' || op === 'add')) {
      workspace.addPropertyOptions(name, optionValuesOf(value));
    }
    const prior: Array<{ id: string; value: PropertyValue | undefined }> = [];
    await Promise.all(
      ids.map((noteId) =>
        notes.editNote(noteId, (doc) => {
          const prev = readProperty(doc, name);
          prior.push({ id: noteId, value: prev });
          const next = computeBulkPropertyValue(prev, op, value, type);
          if (next === undefined) removeProperty(doc, name);
          else setProperty(doc, name, next, null, type === 'other' ? undefined : type);
        }),
      ),
    );
    setEditingProp(false);
    setUndoRecord({
      label: bulkPropertySummary(op, name, ids.length).replace(/\.$/, ''),
      property: name,
      type,
      prior,
    });
  };

  const runUndo = () => {
    const record = undoRecord;
    if (!record) return;
    setUndoRecord(null);
    void Promise.all(
      record.prior.map(({ id, value }) =>
        notes.editNote(id, (doc) => {
          if (value === undefined) removeProperty(doc, record.property);
          else
            setProperty(
              doc,
              record.property,
              value,
              null,
              record.type === 'other' ? undefined : record.type,
            );
        }),
      ),
    ).then(() => {
      showToast({
        text: BULK_PROPERTY_COPY.restored.replace('{name}', record.property),
        tone: 'done',
      });
    });
  };

  const applyTag = async (tag: string) => {
    if (!tagTarget) return;
    const { mode, ids } = tagTarget;
    setTagTarget(null);
    await tagNotes(notes, mode, ids, tag, (id) => noteTagsById.get(id) ?? []);
  };

  const moveSelected = (folderId: string | null) => {
    setMoving(false);
    moveNotes(workspace, list, selectedIds, folderId);
  };

  const trashSelected = () => {
    setTrashing(false);
    const records = selectedIds.map((noteId) => ({ id: noteId, title: titleOf(noteId) }));
    void trashNotes(notes, records, { activeId: activeId ?? null });
    onClear();
  };

  return (
    <>
      {selectedIds.length > 0 ? (
        <div
          ref={setBar}
          className="bx-bulkbar"
          role="region"
          aria-label="Bulk Actions"
          data-testid="base-bulk-bar"
        >
          <span className="bx-bulkcount t-row-label" data-testid="base-bulk-count">
            {selectedIds.length} Selected
          </span>
          <div className="bx-bulksep" aria-hidden="true" />
          <button
            type="button"
            className="btn"
            data-ui="menu"
            data-event="base.bulk.property"
            data-testid="base-bulk-property"
            onClick={() => setEditingProp(true)}
          >
            <Icon name="sliders" size={14} />
            Set Property…
          </button>
          <Menu
            label="Tags"
            icon="hash"
            iconSize={14}
            className="btn"
            data-event="base.bulk.tags"
            testId="base-bulk-tags"
            face={
              <>
                <Icon name="hash" size={14} />
                <span>Tags</span>
              </>
            }
          >
            <MenuItem
              icon="plus"
              data-event="base.bulk.tag-add"
              onClick={() =>
                setTagTarget({
                  mode: 'add',
                  ids: selectedIds,
                  name: selectedIds.length === 1 ? titleOf(selectedIds[0]!) : null,
                  folder: false,
                })
              }
            >
              Add Tag…
            </MenuItem>
            <MenuItem
              icon="close"
              data-event="base.bulk.tag-remove"
              onClick={() =>
                setTagTarget({
                  mode: 'remove',
                  ids: selectedIds,
                  name: selectedIds.length === 1 ? titleOf(selectedIds[0]!) : null,
                  folder: false,
                })
              }
            >
              Remove Tag…
            </MenuItem>
          </Menu>
          <button
            type="button"
            className="btn"
            data-ui="menu"
            data-event="base.bulk.move"
            data-testid="base-bulk-move"
            onClick={() => setMoving(true)}
          >
            <Icon name="folder" size={14} />
            Move to Folder…
          </button>
          <button
            type="button"
            className="btn danger"
            data-ui="menu"
            data-event="base.bulk.trash"
            data-testid="base-bulk-trash"
            onClick={() => setTrashing(true)}
          >
            <Icon name="trash" size={14} />
            Move to Trash
          </button>
          <button
            type="button"
            className="icon-btn"
            data-ui="dismiss"
            data-event="base.bulk.clear"
            data-testid="base-bulk-clear"
            aria-label="Clear Selection"
            data-tip="Clear Selection (Esc)"
            onClick={onClear}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      ) : null}

      {editingProp ? (
        <BulkPropertyDialog
          count={selectedIds.length}
          properties={properties}
          schema={schema}
          onApply={applyProperty}
          onCancel={() => setEditingProp(false)}
        />
      ) : null}

      {tagTarget ? (
        <TagNotesDialog
          target={tagTarget}
          tagsOf={(id) => noteTagsById.get(id) ?? []}
          allNotes={allNoteTags}
          onApply={applyTag}
          onCancel={() => setTagTarget(null)}
        />
      ) : null}

      {moving && tree ? (
        <FolderPicker
          title={`Move ${counted(selectedIds.length, 'Note')}`}
          label="Move to Folder"
          placeholder="Find a folder…"
          action="Move"
          currentId={undefined}
          choices={folderChoices(tree)}
          onChoose={moveSelected}
          onClose={() => setMoving(false)}
        />
      ) : null}

      {trashing ? (
        <ConfirmDialog
          title={`Move ${counted(selectedIds.length, 'Note')} to Trash?`}
          testId="base-bulk-trash-confirm"
          dialog="baseBulkTrash"
          onCancel={() => setTrashing(false)}
          onSubmit={trashSelected}
        >
          <p className="t-help">
            {counted(selectedIds.length, 'note')} will move to Trash and can be restored from Undo
            or Trash.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="base.bulk.trash-cancel"
              onClick={() => setTrashing(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger"
              data-ui="submit"
              data-event="base.bulk.trash-confirm"
            >
              Move to Trash
            </button>
          </div>
        </ConfirmDialog>
      ) : null}

      {undoRecord ? (
        <BulkUndoToast record={undoRecord} onUndo={runUndo} onDismiss={() => setUndoRecord(null)} />
      ) : null}
    </>
  );
}

function BulkUndoToast({
  record,
  onUndo,
  onDismiss,
}: {
  readonly record: BulkUndoRecord;
  readonly onUndo: () => void;
  readonly onDismiss: () => void;
}) {
  const onHold = useHeldTimeout(record, UNDO_MS, onDismiss);
  return (
    <ToastSlot>
      <ActionToast
        tone="done"
        testId="base-bulk-undo-toast"
        icon={<Icon name="check" size={14} />}
        data-event="base.bulk.undo-dismiss"
        onDismiss={onDismiss}
        onHold={onHold}
        actions={
          <button
            type="button"
            className="toast-action"
            data-ui="submit"
            data-event="base.bulk.undo"
            data-testid="base-bulk-undo"
            onClick={onUndo}
          >
            Undo
          </button>
        }
      >
        {record.label}
      </ActionToast>
    </ToastSlot>
  );
}
