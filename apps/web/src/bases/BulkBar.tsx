/**
 * Floating bottom bulk action bar for Bases multi-select (PEN-352):
 * Set/Clear/Add/Remove any property (with single-click Undo toast), Add/Remove Tags (reusing
 * TagNotesDialog), Move to Folder (reusing FolderPicker), and Move to Trash (ConfirmDialog +
 * the app's Undo toast).
 */
import { type BaseProperty, noteProperty } from '@penmoss/core/bases';
import {
  type PropertySchema,
  type PropertyType,
  type PropertyValue,
  isChoiceType,
  optionValuesOf,
  propertyFromInput,
} from '@penmoss/core/properties';
import { counted } from '@penmoss/core/words';
import { readProperty, removeProperty, setProperty } from '@penmoss/model/properties';
import { changeTagInDoc, setFrontmatterTag } from '@penmoss/model/tags';
import { WorkspaceError } from '@penmoss/model/workspace';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import { useMemo, useState } from 'react';
import { useNoteList, useNotes } from '../notes/hooks';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { Menu, MenuItem } from '../shell/Menu';
import { TagNotesDialog, type TagNotesTarget } from '../tags/TagNotesDialog';
import { closeTabsOfTrashed } from '../tabs/trash';
import { ActionToast } from '../toasts/ActionToast';
import { ToastSlot } from '../toasts/ToastSlot';
import { showToast, useHeldTimeout } from '../toasts/toasts';
import { trashAll, trashedNote } from '../trash/trashed';
import { FolderPicker } from '../workspace/FolderPicker';
import { useWorkspace } from '../workspace/hooks';
import { folderChoices, planMoveTo } from '../workspace/model';
import { folderTreeOf, useFolderTree } from '../workspace/tree';
import { type BulkPropertyOp, computeBulkPropertyValue } from './selection';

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

export function BulkBar({
  selectedIds,
  properties,
  schema,
  titleOf,
  onClear,
}: {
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
      label:
        op === 'clear'
          ? `Cleared ${name} on ${counted(ids.length, 'note')}`
          : `Updated ${name} on ${counted(ids.length, 'note')}`,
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
      showToast({ text: `Restored ${record.property}.`, tone: 'done' });
    });
  };

  const applyTag = async (tag: string) => {
    if (!tagTarget) return;
    const { mode, ids } = tagTarget;
    const changing = ids.filter((id) => {
      const has = (noteTagsById.get(id) ?? []).includes(tag);
      return mode === 'add' ? !has : has;
    });
    await Promise.all(
      changing.map((noteId) =>
        notes.editNote(noteId, (doc) => {
          if (mode === 'add') setFrontmatterTag(doc, tag, true);
          else changeTagInDoc(doc, { from: tag, to: null, nested: false });
        }),
      ),
    );
    setTagTarget(null);
    showToast({
      text:
        mode === 'add'
          ? `Added #${tag} to ${counted(changing.length, 'note')}`
          : `Removed #${tag} from ${counted(changing.length, 'note')}`,
      tone: 'done',
      testId: 'base-bulk-toast',
    });
  };

  const moveSelected = (folderId: string | null) => {
    setMoving(false);
    let moved = 0;
    for (const noteId of selectedIds) {
      const fresh = folderTreeOf(workspace.getState().snapshot, list).tree;
      const plan = planMoveTo(fresh, noteId, folderId);
      if (plan.type !== 'move') continue;
      try {
        workspace.apply(plan);
        moved++;
      } catch (error) {
        if (!(error instanceof WorkspaceError)) throw error;
        showToast({ text: `${error.message}.`, tone: 'error' });
        break;
      }
    }
    if (moved > 0) {
      showToast({
        text: `Moved ${counted(moved, 'note')}.`,
        tone: 'done',
        testId: 'base-bulk-toast',
      });
    }
  };

  const trashSelected = () => {
    setTrashing(false);
    const ids = [...selectedIds];
    const records = ids.map((noteId) => ({ id: noteId, title: titleOf(noteId) }));
    const done = trashAll(ids, (noteId) => notes.deleteNote(noteId));
    closeTabsOfTrashed(ids);
    trashedNote.set({ notes: records, done, from: notes });
    onClear();
  };

  return (
    <>
      {selectedIds.length > 0 ? (
        <div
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

function BulkPropertyDialog({
  count,
  properties,
  schema,
  onApply,
  onCancel,
}: {
  readonly count: number;
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  readonly onApply: (
    name: string,
    type: PropertyType,
    op: BulkPropertyOp,
    value: PropertyValue | undefined,
  ) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const editable = useMemo(() => {
    const seen = new Map<string, PropertyType>();
    for (const prop of properties) {
      const bare = noteProperty(prop.id);
      if (bare) seen.set(bare, schema[bare]?.type ?? prop.type ?? 'text');
    }
    for (const [name, entry] of Object.entries(schema)) {
      if (!seen.has(name)) seen.set(name, entry.type);
    }
    return [...seen.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [properties, schema]);

  const [propName, setPropName] = useState(editable[0]?.[0] ?? '');
  const [op, setOp] = useState<BulkPropertyOp>('set');
  const [textValue, setTextValue] = useState('');
  const [checkedValue, setCheckedValue] = useState(true);
  const [selectedChoices, setSelectedChoices] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);

  const propType: PropertyType =
    editable.find(([name]) => name === propName)?.[1] ?? schema[propName]?.type ?? 'text';
  const options = isChoiceType(propType) ? (schema[propName]?.options ?? []) : [];
  const listLike = propType === 'multiselect' || propType === 'list';

  const opChoices: readonly { readonly value: BulkPropertyOp; readonly label: string }[] = listLike
    ? [
        { value: 'set', label: 'Replace' },
        { value: 'add', label: 'Add' },
        { value: 'remove', label: 'Remove' },
        { value: 'clear', label: 'Clear' },
      ]
    : [
        { value: 'set', label: 'Set Value' },
        { value: 'clear', label: 'Clear' },
      ];

  const effectiveOp: BulkPropertyOp = !listLike && (op === 'add' || op === 'remove') ? 'set' : op;

  const submit = () => {
    const trimmedName = propName.trim();
    if (!trimmedName || busy) return;
    let nextValue: PropertyValue | undefined;
    if (effectiveOp !== 'clear') {
      if (propType === 'checkbox') {
        nextValue = checkedValue;
      } else if (propType === 'select') {
        const picked = selectedChoices[0] ?? textValue.trim();
        if (!picked) return;
        nextValue = picked;
      } else if (propType === 'multiselect') {
        const extra = textValue
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const merged = [...new Set([...selectedChoices, ...extra])];
        if (merged.length === 0) return;
        nextValue = merged;
      } else {
        const parsed = propertyFromInput(propType === 'other' ? 'text' : propType, textValue);
        if (parsed === undefined) return;
        nextValue = parsed;
      }
    }
    setBusy(true);
    void onApply(trimmedName, propType, effectiveOp, nextValue).catch((error: unknown) => {
      setBusy(false);
      showToast({
        text: `Couldn’t update ${trimmedName}: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'error',
      });
    });
  };

  return (
    <ConfirmDialog
      title={`Set Property on ${counted(count, 'Note')}`}
      testId="base-bulk-property-dialog"
      dialog="baseBulkProperty"
      onCancel={onCancel}
      onSubmit={submit}
    >
      <div className="bx-bulkprop">
        <label className="bx-bulkfield">
          <span className="t-row-label">Property</span>
          {editable.length > 0 ? (
            <Select
              aria-label="Property"
              data-event="base.bulk.property-pick"
              data-testid="base-bulk-property-name"
              value={propName}
              onChange={(event) => {
                setPropName(event.target.value);
                setSelectedChoices([]);
                setTextValue('');
              }}
            >
              {editable.map(([name]) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          ) : (
            <input
              className="input"
              aria-label="Property"
              data-event="base.bulk.property-pick"
              data-testid="base-bulk-property-name"
              placeholder="Property name"
              value={propName}
              onChange={(event) => setPropName(event.target.value)}
            />
          )}
        </label>
        <label className="bx-bulkfield">
          <span className="t-row-label">Action</span>
          <Select
            aria-label="Action"
            data-event="base.bulk.property-op"
            data-testid="base-bulk-property-op"
            value={effectiveOp}
            onChange={(event) => setOp(event.target.value as BulkPropertyOp)}
          >
            {opChoices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </Select>
        </label>
        {effectiveOp !== 'clear' ? (
          <div className="bx-bulkfield">
            <span className="t-row-label">Value</span>
            {propType === 'checkbox' ? (
              <label className="bx-bulkcheck">
                <input
                  type="checkbox"
                  data-event="base.bulk.property-value"
                  checked={checkedValue}
                  onChange={(event) => setCheckedValue(event.target.checked)}
                />
                <span>{checkedValue ? 'Checked' : 'Unchecked'}</span>
              </label>
            ) : isChoiceType(propType) && options.length > 0 ? (
              <div className="bx-bulkchoices" data-testid="base-bulk-choices">
                {options.map((option) => {
                  const picked = selectedChoices.includes(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className={picked ? 'btn primary' : 'btn'}
                      aria-pressed={picked}
                      data-ui="option"
                      data-event="base.bulk.property-choice"
                      data-option={option.value}
                      onClick={() => {
                        if (propType === 'select') setSelectedChoices([option.value]);
                        else
                          setSelectedChoices((prev) =>
                            prev.includes(option.value)
                              ? prev.filter((each) => each !== option.value)
                              : [...prev, option.value],
                          );
                      }}
                    >
                      {option.value}
                    </button>
                  );
                })}
              </div>
            ) : (
              <input
                className="input"
                aria-label="Value"
                data-event="base.bulk.property-value"
                data-testid="base-bulk-property-value"
                type={
                  propType === 'number'
                    ? 'number'
                    : propType === 'date'
                      ? 'date'
                      : propType === 'datetime'
                        ? 'datetime-local'
                        : 'text'
                }
                placeholder={
                  propType === 'list' || propType === 'multiselect'
                    ? 'Comma-separated values'
                    : 'Value'
                }
                value={textValue}
                onChange={(event) => setTextValue(event.target.value)}
              />
            )}
          </div>
        ) : null}
      </div>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="base.bulk.property-cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          disabled={busy || !propName.trim()}
          data-ui="submit"
          data-event="base.bulk.property-apply"
          data-testid="base-bulk-property-apply"
        >
          Apply
        </button>
      </div>
    </ConfirmDialog>
  );
}
