/**
 * Workspaces (PEN-374): Window → Workspaces… and Save Workspace…, in the palette too. One dialog
 * lists the workspaces kept on this device, each with how many panes and tabs it holds; choosing
 * one puts its panes and tabs, and the sidebar as it was, in place of the window's, with Undo in a
 * toast. A name and Save keep the window as it is now; a name already kept asks first, in a
 * dialog of its own, before replacing it.
 * Rename in place; Delete asks first.
 */
import { counted, timeAgo } from '@penmoss/core/words';
import { Icon } from '@penmoss/ui/icons';
import { useCallback, useState } from 'react';
import { useTypedLength } from '../analytics/typed';
import { useCommand } from '../commands/hooks';
import { ConfirmBlock } from '../shell/ConfirmBlock';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { useNarrowWindow } from '../shell/media';
import { sidebarCollapsedPref } from '../shell/sidebar';
import { useSourcesRegistry } from '../sources/hooks';
import { ActionToast } from '../toasts/ActionToast';
import { useHeldTimeout } from '../toasts/toasts';
import { ToastSlot } from '../toasts/ToastSlot';
import type { TabsController } from './controller';
import { useWindowTabs } from './hooks';
import { layoutValue, readLayoutValue } from './persist';
import {
  cleanName,
  layoutOf,
  MAX_NAME,
  sameName,
  useWorkspaces,
  withoutWorkspace,
  withRenamed,
  withSaved,
  workspaceShape,
  workspacesPref,
  type Workspace,
} from './workspaces';

/** How long the toast after opening a workspace stays, with its Undo. */
const OPENED_MS = 8000;

/** What Undo puts back: the window as it was before a workspace opened. */
interface Opened {
  readonly name: string;
  readonly before: Record<string, unknown>;
  readonly rail: boolean;
}

/** The Workspaces commands and dialog, and the toast after one opens: the main window's. */
export function Workspaces() {
  const tabs = useWindowTabs();
  const narrow = useNarrowWindow();
  const registry = useSourcesRegistry();
  const [open, setOpen] = useState<'open' | 'save' | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const can = () => tabs !== null && !narrow;
  useCommand('workspace.open', () => setOpen('open'), can);
  useCommand('workspace.save', () => setOpen('save'), can);

  // A note in Trash, or one no notebook knows, leaves its tab (as the tabs do at launch, A1501).
  const known = useCallback(
    (note: string) => {
      const source = registry.sourceOfNote(note);
      return source ? source.notes.list().some((entry) => entry.id === note) : false;
    },
    [registry],
  );

  const choose = (workspace: Workspace) => {
    const layout = layoutOf(workspace);
    if (!tabs || !layout) return;
    setOpened({
      name: workspace.name,
      before: layoutValue(tabs.getLayout(), { withClosed: false }),
      rail: sidebarCollapsedPref.read(),
    });
    tabs.replaceLayout(layout, known);
    sidebarCollapsedPref.write(workspace.rail);
    setOpen(null);
  };
  const undo = () => {
    const before = opened && readLayoutValue(opened.before);
    if (tabs && before) tabs.replaceLayout(before);
    if (opened) sidebarCollapsedPref.write(opened.rail);
    setOpened(null);
  };

  return (
    <>
      {open && tabs ? (
        <WorkspacesDialog
          tabs={tabs}
          startOn={open}
          onChoose={choose}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <OpenedToast opened={opened} onUndo={undo} onDone={() => setOpened(null)} />
    </>
  );
}

function OpenedToast({
  opened,
  onUndo,
  onDone,
}: {
  readonly opened: Opened | null;
  readonly onUndo: () => void;
  readonly onDone: () => void;
}) {
  const setHeld = useHeldTimeout(opened, OPENED_MS, onDone);
  return (
    <ToastSlot>
      {opened ? (
        <ActionToast
          tone="info"
          testId="workspace-opened-toast"
          data-event="workspaces.toast.dismiss"
          icon={<Icon name="columns" />}
          actions={
            <button
              type="button"
              className="toast-action"
              data-ui="submit"
              data-event="workspaces.toast.undo"
              data-testid="workspace-undo"
              onClick={onUndo}
            >
              Undo
            </button>
          }
          onDismiss={onDone}
          onHold={setHeld}
        >
          <span role="status">
            Opened “<bdi>{opened.name}</bdi>”.
          </span>
        </ActionToast>
      ) : null}
    </ToastSlot>
  );
}

/** "2 panes · 5 tabs · saved 3 days ago". */
function shapeWords(workspace: Workspace): string {
  const { panes, tabs } = workspaceShape(workspace);
  const parts = [counted(panes, 'pane'), counted(tabs, 'tab')];
  if (workspace.savedAt > 0) parts.push(`saved ${timeAgo(workspace.savedAt)}`);
  return parts.join(' · ');
}

function WorkspacesDialog({
  tabs,
  startOn,
  onChoose,
  onClose,
}: {
  readonly tabs: Pick<TabsController, 'getLayout'>;
  /** Where the focus starts: the first workspace, or the name to save under. */
  readonly startOn: 'open' | 'save';
  readonly onChoose: (workspace: Workspace) => void;
  readonly onClose: () => void;
}) {
  const list = useWorkspaces();
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  /** The workspace a save under its name would replace, asked about first. */
  const [asking, setAsking] = useState<Workspace | null>(null);
  const typedName = useTypedLength('workspaces', 'name', name);
  const typedRename = useTypedLength('workspaces', 'other', renaming?.to ?? '');
  const clean = cleanName(name);
  const replacing = clean ? list.find((each) => sameName(each.name, clean)) : undefined;
  const write = (under: string) => {
    workspacesPref.write(withSaved(list, under, tabs.getLayout(), sidebarCollapsedPref.read()));
    setName('');
  };
  const save = () => {
    if (!clean) return;
    if (replacing) setAsking(replacing);
    else write(clean);
  };
  const rename = () => {
    if (!renaming) return;
    workspacesPref.write(withRenamed(list, renaming.from, renaming.to));
    setRenaming(null);
  };
  const renameProblem = (() => {
    if (!renaming) return null;
    const to = cleanName(renaming.to);
    if (!to) return 'A workspace needs a name.';
    return list.some((each) => sameName(each.name, to) && !sameName(each.name, renaming.from))
      ? `There is already a workspace called “${to}”.`
      : null;
  })();

  return (
    <>
      <ConfirmDialog
        title="Workspaces"
        className="confirm ws-dialog"
        dialog="workspaces"
        testId="workspaces-dialog"
        onCancel={onClose}
        // The form's Enter saves under the name typed (Save is its submit).
        onSubmit={save}
      >
        <p className="muted t-help">
          A workspace keeps this window’s panes and tabs, and the sidebar, to come back to.
          Workspaces stay on this device.
        </p>
        {list.length === 0 ? (
          <p className="ws-empty muted" data-testid="workspaces-empty">
            No Saved Workspaces
          </p>
        ) : (
          <ul className="ws-rows" aria-label="Saved Workspaces">
            {list.map((workspace, index) => (
              <li key={workspace.name} data-testid="workspace-row">
                {renaming && sameName(renaming.from, workspace.name) ? (
                  <div className="ws-row">
                    <input
                      {...typedRename}
                      className="input"
                      aria-label={`New Name for ${workspace.name}`}
                      data-testid="workspace-rename-field"
                      maxLength={MAX_NAME}
                      value={renaming.to}
                      autoFocus
                      onChange={(event) => setRenaming({ ...renaming, to: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          if (!renameProblem) rename();
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          setRenaming(null);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn"
                      data-ui="dismiss"
                      data-event="workspaces.rename-cancel"
                      onClick={() => setRenaming(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn primary"
                      data-ui="submit"
                      data-event="workspaces.rename-save"
                      data-testid="workspace-rename-save"
                      disabled={renameProblem !== null}
                      onClick={rename}
                    >
                      Rename
                    </button>
                  </div>
                ) : (
                  <div className="ws-row">
                    <button
                      type="button"
                      className="ws-open"
                      data-ui="item"
                      data-event="workspaces.open"
                      data-testid="workspace-open"
                      data-autofocus={startOn === 'open' && index === 0 ? '' : undefined}
                      onClick={() => onChoose(workspace)}
                    >
                      <span className="ws-name">
                        <bdi>{workspace.name}</bdi>
                      </span>
                      <span className="ws-meta">{shapeWords(workspace)}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Rename ${workspace.name}`}
                      data-tip="Rename Workspace"
                      data-ui="item"
                      data-event="workspaces.rename"
                      data-testid="workspace-rename"
                      onClick={() => {
                        setDeleting(null);
                        setRenaming({ from: workspace.name, to: workspace.name });
                      }}
                    >
                      <Icon name="pencil" size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Delete ${workspace.name}`}
                      data-tip="Delete Workspace"
                      data-ui="item"
                      data-event="workspaces.delete"
                      data-testid="workspace-delete"
                      onClick={() => {
                        setRenaming(null);
                        setDeleting(workspace.name);
                      }}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                )}
                {renaming && sameName(renaming.from, workspace.name) && renameProblem ? (
                  <p className="ws-error" role="alert">
                    {renameProblem}
                  </p>
                ) : null}
                {deleting !== null && sameName(deleting, workspace.name) ? (
                  <ConfirmBlock
                    className="ws-confirm"
                    title={`Delete “${workspace.name}”?`}
                    testId="workspace-delete-ask"
                    onCancel={() => setDeleting(null)}
                  >
                    <p className="muted">Its notes stay as they are; only the layout goes.</p>
                    <div className="confirm-actions">
                      <button
                        type="button"
                        className="btn"
                        data-ui="dismiss"
                        data-event="workspaces.delete-cancel"
                        onClick={() => setDeleting(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn danger"
                        data-ui="submit"
                        data-event="workspaces.delete-confirm"
                        data-testid="workspace-delete-confirm"
                        onClick={() => {
                          workspacesPref.write(withoutWorkspace(list, workspace.name));
                          setDeleting(null);
                        }}
                      >
                        Delete Workspace
                      </button>
                    </div>
                  </ConfirmBlock>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <div className="ws-save">
          <input
            {...typedName}
            className="input"
            placeholder="Name This Layout"
            aria-label="Workspace Name"
            data-testid="workspace-name"
            maxLength={MAX_NAME}
            value={name}
            data-autofocus={startOn === 'save' || list.length === 0 ? '' : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            type="submit"
            className="btn"
            data-ui="submit"
            data-event="workspaces.save"
            data-testid="workspace-save"
            disabled={!clean}
          >
            Save Workspace
          </button>
        </div>
        <div className="confirm-actions">
          <button
            type="button"
            className="btn"
            data-ui="dismiss"
            data-event="workspaces.done"
            data-testid="workspaces-done"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </ConfirmDialog>
      {asking ? (
        <ConfirmDialog
          title={`Replace “${asking.name}”?`}
          dialog="workspaceReplace"
          testId="workspace-replace-ask"
          onCancel={() => setAsking(null)}
          onSubmit={() => {
            write(clean || asking.name);
            setAsking(null);
          }}
        >
          <p>
            Its panes and tabs become this window’s as they are now. The notes stay as they are.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="workspaces.replace-cancel"
              onClick={() => setAsking(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger-fill"
              data-ui="submit"
              data-event="workspaces.replace"
              data-testid="workspace-replace-confirm"
            >
              Replace Workspace
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
