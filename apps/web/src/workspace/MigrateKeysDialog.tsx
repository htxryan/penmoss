import { useEffect, useState } from 'react';
import { keyPrefixProblem, normaliseKeyPrefix } from '@penmoss/core/keys';
import { counted } from '@penmoss/core/words';
import { useTypedLength } from '../analytics';
import { ConfirmDialog } from '../shell';

export interface MigrationPreviewItem {
  readonly id: string;
  readonly key: string;
  readonly oldTitle: string;
  readonly newTitle: string;
}

export interface MigrateKeysDialogProps {
  readonly folderName: string;
  readonly defaultPrefix: string | null;
  readonly preview: (prefix: string | null) => Promise<{
    readonly prefix: string | null;
    readonly floor: number;
    readonly nextNumber?: number;
    readonly items: readonly MigrationPreviewItem[];
  }>;
  readonly onApply: (prefix: string | null) => Promise<void>;
  readonly onCancel: () => void;
}

/** Dry-run preview and opt-in migration of legacy `<PREFIX>-<n>: <title>` notes in a folder subtree. */
export function MigrateKeysDialog({
  folderName,
  defaultPrefix,
  preview,
  onApply,
  onCancel,
}: MigrateKeysDialogProps) {
  const [prefixInput, setPrefixInput] = useState(defaultPrefix ?? '');
  const [plan, setPlan] = useState<{
    readonly prefix: string | null;
    readonly floor: number;
    readonly nextNumber?: number;
    readonly items: readonly MigrationPreviewItem[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const typedPrefix = useTypedLength('migrateKeys', 'name', prefixInput);

  const trimmed = prefixInput.trim();
  const prefixError = trimmed ? keyPrefixProblem(trimmed) : null;
  const filterPrefix = trimmed && !prefixError ? normaliseKeyPrefix(trimmed) : null;

  useEffect(() => {
    if (prefixError) return;
    let cancelled = false;
    void preview(filterPrefix).then((result) => {
      if (!cancelled) setPlan(result);
    });
    return () => {
      cancelled = true;
    };
  }, [preview, filterPrefix, prefixError]);

  const activePlan = prefixError ? null : plan;
  const items = activePlan?.items ?? [];
  const canApply = !busy && !prefixError && items.length > 0;

  const submit = () => {
    if (!canApply) return;
    setBusy(true);
    void onApply(filterPrefix).finally(() => setBusy(false));
  };

  return (
    <ConfirmDialog
      title={`Migrate Keys from Titles in “${folderName}”`}
      dialog="migrateKeys"
      testId="migrate-keys-dialog"
      className="confirm migrate-keys-dialog"
      onCancel={onCancel}
      onSubmit={submit}
    >
      <div className="folder-keys-form">
        <p className="muted">
          Extracts leading keys such as <code>PEN-12: Fix Sync</code> into each note’s Key field,
          trims the prefix from its title, and configures this folder’s key counter.
        </p>
        <div className="folder-keys-field">
          <label htmlFor="migrate-key-prefix">Prefix Filter (Optional)</label>
          <input
            id="migrate-key-prefix"
            className="input"
            value={prefixInput}
            placeholder="Auto-detect (e.g. PEN)"
            data-testid="migrate-key-prefix"
            {...typedPrefix}
            onChange={(event) => setPrefixInput(event.target.value.toUpperCase())}
          />
          {prefixError ? (
            <p className="error" role="alert">
              {prefixError}
            </p>
          ) : null}
        </div>
        {activePlan ? (
          items.length === 0 ? (
            <p className="muted" data-testid="migrate-keys-empty">
              No unkeyed notes with matching title prefixes were found in this folder or its
              subfolders.
            </p>
          ) : (
            <div>
              <p className="muted" data-testid="migrate-keys-summary">
                {counted(items.length, 'note')} will receive keys under{' '}
                <code>{activePlan.prefix}</code> (next key:{' '}
                <span className="pm-key-chip">
                  {activePlan.prefix}-{activePlan.nextNumber ?? activePlan.floor + 1}
                </span>
                ).
              </p>
              <div className="migrate-keys-list" data-testid="migrate-keys-list">
                {items.map((item) => (
                  <div key={item.id} className="migrate-keys-row">
                    <span className="pm-key-chip">{item.key}</span>
                    <span>{item.newTitle}</span>
                  </div>
                ))}
              </div>
            </div>
          )
        ) : null}
      </div>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="folder.migrate-keys.cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          disabled={!canApply}
          data-ui="submit"
          data-event="folder.migrate-keys.apply"
          data-testid="migrate-keys-apply"
        >
          {busy ? 'Migrating…' : `Migrate ${counted(items.length, 'Note')}`}
        </button>
      </div>
    </ConfirmDialog>
  );
}
