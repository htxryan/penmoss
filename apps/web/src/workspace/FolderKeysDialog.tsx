import { useRef, useState } from 'react';
import { keyPrefixProblem, normaliseKeyPrefix } from '@penmoss/core/keys';
import { useTypedLength } from '../analytics/typed';
import { ConfirmDialog } from '../shell/ConfirmDialog';

export interface FolderKeysDialogProps {
  readonly folderName: string;
  readonly currentPrefix: string | null;
  readonly currentFloor: number;
  readonly currentInherit: boolean;
  readonly inheritedFrom: { readonly folderName: string; readonly prefix: string } | null;
  readonly nextPreview: (prefix: string, floor: number) => string;
  readonly onSave: (config: {
    readonly prefix: string | null;
    readonly floor: number;
    readonly inherit: boolean;
  }) => void;
  readonly onCancel: () => void;
}

/** Configures or turns off a folder's auto-incrementing sequential key counter. */
export function FolderKeysDialog({
  folderName,
  currentPrefix,
  currentFloor,
  currentInherit,
  inheritedFrom,
  nextPreview,
  onSave,
  onCancel,
}: FolderKeysDialogProps) {
  const [prefix, setPrefix] = useState(currentPrefix ?? '');
  const [floorText, setFloorText] = useState(currentFloor > 0 ? String(currentFloor) : '0');
  const [inherit, setInherit] = useState(currentInherit);
  const disableAction = useRef(false);
  const typedPrefix = useTypedLength('folderKeys', 'name', prefix);
  const typedFloor = useTypedLength('folderKeys', 'other', floorText);

  const trimmed = prefix.trim();
  const normalised = trimmed ? normaliseKeyPrefix(trimmed) : null;
  const prefixError = trimmed ? keyPrefixProblem(trimmed) : null;
  const parsedFloor = Number.parseInt(floorText.trim() || '0', 10);
  const floorError =
    !Number.isSafeInteger(parsedFloor) || parsedFloor < 0
      ? 'Starting floor must be a whole number (0 or higher).'
      : null;
  const canSave = trimmed.length > 0 && !prefixError && !floorError;
  const preview = normalised && !floorError ? nextPreview(normalised, parsedFloor) : null;

  const submit = () => {
    if (disableAction.current) {
      disableAction.current = false;
      onSave({ prefix: null, floor: currentFloor, inherit: true });
      return;
    }
    if (!canSave || !normalised) return;
    onSave({ prefix: normalised, floor: parsedFloor, inherit });
  };

  return (
    <ConfirmDialog
      title={`Key Counter for “${folderName}”`}
      dialog="folderKeys"
      testId="folder-keys-dialog"
      className="confirm folder-keys-dialog"
      onCancel={onCancel}
      onSubmit={submit}
    >
      <div className="folder-keys-form">
        <p className="muted">
          New notes created in this folder receive sequential keys automatically (for example{' '}
          <code>PEN-1</code>, <code>PEN-2</code>). Existing notes keep their keys when moved.
        </p>
        {inheritedFrom && !currentPrefix ? (
          <p className="muted" data-testid="folder-keys-inherited">
            Currently inheriting <code>{inheritedFrom.prefix}</code> from “
            {inheritedFrom.folderName}”. Setting a prefix here overrides it for this folder.
          </p>
        ) : null}
        <div className="folder-keys-field">
          <label htmlFor="folder-key-prefix">Prefix</label>
          <input
            id="folder-key-prefix"
            className="input"
            value={prefix}
            placeholder="PEN"
            autoFocus
            data-testid="folder-key-prefix"
            {...typedPrefix}
            onChange={(event) => setPrefix(event.target.value.toUpperCase())}
          />
          {prefixError ? (
            <p className="error" role="alert">
              {prefixError}
            </p>
          ) : null}
        </div>
        <div className="folder-keys-field">
          <label htmlFor="folder-key-floor">Highest Issued Number (Floor)</label>
          <input
            id="folder-key-floor"
            className="input"
            type="number"
            min={0}
            value={floorText}
            data-testid="folder-key-floor"
            {...typedFloor}
            onChange={(event) => setFloorText(event.target.value)}
          />
          {floorError ? (
            <p className="error" role="alert">
              {floorError}
            </p>
          ) : null}
        </div>
        <label className="folder-keys-check">
          <input
            type="checkbox"
            checked={inherit}
            data-event="folder.keys.inherit"
            data-testid="folder-key-inherit"
            onChange={(event) => setInherit(event.target.checked)}
          />
          <span>Inherit Counter in Subfolders</span>
        </label>
        {preview ? (
          <p className="muted" data-testid="folder-keys-preview">
            Next key: <span className="pm-key-chip">{preview}</span>
          </p>
        ) : null}
      </div>
      <div className="confirm-actions">
        {currentPrefix ? (
          <button
            type="submit"
            className="btn"
            data-ui="submit"
            data-event="folder.keys.disable"
            data-testid="folder-keys-disable"
            onClick={() => {
              disableAction.current = true;
            }}
          >
            Turn Off
          </button>
        ) : null}
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="folder.keys.cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          disabled={!canSave}
          data-ui="submit"
          data-event="folder.keys.save"
          data-testid="folder-keys-save"
        >
          Save Counter
        </button>
      </div>
    </ConfirmDialog>
  );
}
