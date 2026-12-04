/**
 * File → Import Obsidian Vault… (PEN-208 T5, A1759): choose the vault's folder, see what it holds
 * and pick the notebook, then the import with its progress, then what came in (its bases listed,
 * PEN-273) and what stayed behind and why. Running it again on the same vault brings in only the notes added since.
 */
import { baseViewsText, leftOutWhy, notAVault, type Vault } from '@penmoss/core/obsidian';
import { counted } from '@penmoss/core/words';
import { Select } from '@penmoss/ui/controls/Select';
import { useId, useRef, useState } from 'react';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { useAllSources } from '../sources/hooks';
import {
  importObsidian,
  vaultCounts,
  vaultFromFiles,
  type ObsidianImport,
} from './obsidian-import';
import './obsidian-import.css';

type Step =
  | { readonly kind: 'choose'; readonly problem: string | null }
  | { readonly kind: 'found'; readonly vault: Vault; readonly problem: string | null }
  | {
      readonly kind: 'importing';
      readonly vault: Vault;
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly kind: 'done';
      readonly vault: Vault;
      readonly notebook: string;
      readonly result: ObsidianImport;
    };

export function ImportObsidianDialog({
  notebookId,
  onClose,
  onShow,
}: {
  /** The notebook it goes to unless another is chosen: the open note's, or the Journal's. */
  notebookId: string | null;
  onClose: (restore?: boolean) => void;
  /** Show Folder: opens this note, the first in the vault's folder, revealed in the sidebar. */
  onShow: (noteId: string) => void;
}) {
  const sources = useAllSources();
  const notebooks = sources.all;
  const [target, setTarget] = useState(
    notebooks.find((source) => source.id === notebookId)?.id ??
      sources.journal?.id ??
      notebooks[0]?.id ??
      '',
  );
  const [step, setStep] = useState<Step>({ kind: 'choose', problem: null });
  const input = useRef<HTMLInputElement>(null);
  const notebookField = useId();

  const chosen = (files: FileList | null) => {
    const vault = vaultFromFiles([...(files ?? [])]);
    if (!vault) return;
    setStep(
      vaultCounts(vault).notes === 0
        ? { kind: 'choose', problem: notAVault(vault.name) }
        : { kind: 'found', vault, problem: null },
    );
  };

  const run = (vault: Vault) => {
    const source = notebooks.find((each) => each.id === target);
    if (!source) return;
    setStep({ kind: 'importing', vault, done: 0, total: vaultCounts(vault).notes });
    importObsidian({ notes: source.notes, workspace: source.workspace }, vault, (done, total) =>
      setStep({ kind: 'importing', vault, done, total }),
    ).then(
      (result) => setStep({ kind: 'done', vault, notebook: source.name, result }),
      (error: unknown) =>
        setStep({
          kind: 'found',
          vault,
          problem: `Couldn’t import it: ${error instanceof Error ? error.message : 'something went wrong'}.`,
        }),
    );
  };

  const cancel = () => {
    if (step.kind !== 'importing') onClose();
  };

  const picker = (
    <input
      ref={input}
      type="file"
      hidden
      data-testid="import-obsidian-folder"
      // The folder picker: every file in the chosen folder, with its path under it.
      {...{ webkitdirectory: '' }}
      onChange={(event) => {
        chosen(event.target.files);
        event.target.value = '';
      }}
    />
  );

  if (step.kind === 'choose') {
    return (
      <ConfirmDialog
        title="Import an Obsidian Vault"
        testId="import-obsidian"
        className="confirm import-dialog"
        dialog="importObsidian"
        onCancel={cancel}
        onSubmit={() => input.current?.click()}
      >
        <p>
          Choose the vault’s folder. Its notes, folders, pictures, tags, properties and bases come
          in, in a new folder named after it.
        </p>
        {step.problem ? (
          <p className="import-problem" role="alert">
            {step.problem}
          </p>
        ) : null}
        {picker}
        <div className="confirm-actions">
          <button
            type="button"
            className="btn"
            data-ui="dismiss"
            data-event="import.obsidian.cancel"
            onClick={() => onClose()}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn primary"
            data-ui="submit"
            data-event="import.obsidian.choose"
            data-testid="import-obsidian-choose"
            autoFocus
          >
            Choose Vault…
          </button>
        </div>
      </ConfirmDialog>
    );
  }

  if (step.kind === 'found') {
    const counts = vaultCounts(step.vault);
    return (
      <ConfirmDialog
        title={
          <>
            Import “<span data-user-text>{step.vault.name}</span>”?
          </>
        }
        testId="import-obsidian"
        className="confirm import-dialog"
        dialog="importObsidian"
        onCancel={cancel}
        onSubmit={() => run(step.vault)}
      >
        <p data-testid="import-obsidian-found">
          Found {counted(counts.notes, 'note')}
          {counts.folders > 0 ? ` in ${counted(counts.folders, 'folder')}` : ''}
          {counts.bases > 0 ? `, ${counted(counts.bases, 'base')}` : ''}
          {counts.files > 0
            ? `, and ${counted(counts.files, 'picture or file', 'pictures and files')}`
            : ''}
          .
        </p>
        {notebooks.length > 1 ? (
          <div className="import-row">
            <label className="t-row-label" htmlFor={notebookField}>
              Notebook
            </label>
            <Select
              id={notebookField}
              size="small"
              data-event="import.obsidian.notebook"
              data-testid="import-obsidian-notebook"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            >
              {notebooks.map((source) => (
                <option key={source.id} value={source.id} data-user-text>
                  {source.name}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        <p className="t-help muted">
          The notes go in a folder named “{step.vault.name}”. Notes brought in from it before stay
          as they are.
        </p>
        {step.problem ? (
          <p className="import-problem" role="alert">
            {step.problem}
          </p>
        ) : null}
        <div className="confirm-actions">
          <button
            type="button"
            className="btn"
            data-ui="dismiss"
            data-event="import.obsidian.cancel"
            onClick={() => onClose()}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn primary"
            data-ui="submit"
            data-event="import.obsidian.confirm"
            data-testid="import-obsidian-confirm"
            autoFocus
          >
            Import
          </button>
        </div>
      </ConfirmDialog>
    );
  }

  if (step.kind === 'importing') {
    return (
      <ConfirmDialog
        title={
          <>
            Importing “<span data-user-text>{step.vault.name}</span>”…
          </>
        }
        testId="import-obsidian"
        className="confirm import-dialog"
        dialog="importObsidian"
        onCancel={cancel}
        onSubmit={() => undefined}
      >
        <progress
          className="ai-progress"
          max={Math.max(step.total, 1)}
          value={step.done}
          aria-label="Notes imported"
        />
        <p className="muted" role="status">
          {step.done} of {counted(step.total, 'note')}
        </p>
      </ConfirmDialog>
    );
  }

  const { plan, notes, bases } = step.result;
  const leftOut = plan.leftOut;
  const nothing = notes.length === 0 && bases.length === 0;
  const imported = [
    notes.length > 0 ? counted(notes.length, 'Note') : '',
    bases.length > 0 ? counted(bases.length, 'Base') : '',
  ]
    .filter(Boolean)
    .join(' and ');
  return (
    <ConfirmDialog
      title={nothing ? 'Nothing New to Import' : `Imported ${imported}`}
      testId="import-obsidian"
      className="confirm import-dialog"
      dialog="importObsidian"
      onCancel={() => onClose()}
      onSubmit={() => {
        // The first note at the vault's top, else its first note: its folder opens with it.
        const top = plan.notes.findIndex((note) => !note.path.includes('/'));
        const first = notes[top >= 0 ? top : 0] ?? bases[0];
        if (first) onShow(first);
        else onClose();
      }}
    >
      <p data-testid="import-obsidian-result">
        {nothing
          ? plan.skipped === 1
            ? `The one note in “${plan.vault}” was brought in before.`
            : `All ${counted(plan.skipped, 'note')} in “${plan.vault}” were brought in before.`
          : `They’re in “${plan.vault}”, in ${step.notebook}` +
            (plan.files.size > 0
              ? `, with ${counted(plan.files.size, 'picture or file', 'pictures and files')}.`
              : '.')}
      </p>
      {notes.length > 0 && plan.skipped > 0 ? (
        <p className="t-help muted">
          {counted(plan.skipped, 'note')} brought in before stayed as{' '}
          {plan.skipped === 1 ? 'it was' : 'they were'}.
        </p>
      ) : null}
      {plan.unresolved > 0 ? (
        <p className="t-help muted">
          {counted(plan.unresolved, 'link')} {plan.unresolved === 1 ? 'points' : 'point'} at notes
          that weren’t in the vault; they stay links to notes not made yet.
        </p>
      ) : null}
      {plan.bases.length > 0 ? (
        <div data-testid="import-obsidian-bases">
          <p className="t-row-label">Bases</p>
          <ul className="import-left-out">
            {plan.bases.map((base) => (
              <li key={base.id} data-user-text>
                {base.path.replace(/\.base$/i, '')}: {baseViewsText(base)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {leftOut.length > 0 ? (
        <details data-testid="import-obsidian-left-out">
          <summary className="t-row-label" data-event="import.obsidian.left-out">
            Left Out ({leftOut.length})
          </summary>
          <ul className="import-left-out">
            {leftOut.map((item) => (
              <li key={`${item.path}:${item.detail ?? ''}`} data-user-text>
                {item.path}: {leftOutWhy(item)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="import.obsidian.done"
          data-testid="import-obsidian-done"
          onClick={() => onClose()}
          autoFocus={nothing}
        >
          Done
        </button>
        {!nothing ? (
          <button
            type="submit"
            className="btn primary"
            data-ui="submit"
            data-event="import.obsidian.show-folder"
            data-testid="import-obsidian-show"
            autoFocus
          >
            Show Folder
          </button>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}
