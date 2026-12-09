/**
 * New Page… (PEN-297 T6), and New <Kind>… for any plug-in's kind: a name, and for a kind agents
 * can build (one with a guide for agents, as Pages has), what it should be, in your own words.
 * Create makes it in the folder New was chosen in and opens it; what you described goes on it
 * as a comment sent to the agent session you pick, which builds it while you watch (A1874), as a
 * comment sent from Comments does. Left empty, the page starts blank.
 */
import { folderPath } from '@penmoss/core/workspace';
import type { CommentTarget } from '@penmoss/model/comments';
import { PAGES_ID, type KindManifest } from '@penmoss/plugins';
import { useState } from 'react';
import { deviceAuthor, startNoteThread } from '../notes/comments';
import { SendTo } from '../notes/CommentsPanel';
import { useNotes } from '../notes/hooks';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { useSource } from '../sources/hooks';
import { useWorkspace, useWorkspaceState } from '../workspace/hooks';
import { newItem } from './new-item';

/** The longest description New <Kind>… takes. */
const MAX_DESCRIPTION = 4000;

export function NewItemDialog({
  folderId,
  pluginId,
  kind,
  onClose,
}: {
  readonly folderId: string | null;
  readonly pluginId: string;
  readonly kind: KindManifest;
  readonly onClose: (restoreFocus?: boolean) => void;
}) {
  const notes = useNotes();
  const workspace = useWorkspace();
  const source = useSource();
  const { snapshot } = useWorkspaceState();
  const own = pluginId === PAGES_ID;
  const describable = kind.agentGuide !== undefined;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [target, setTarget] = useState<CommentTarget | null>(null);
  const goesIn =
    folderId === null
      ? `${source?.name ?? 'This Notebook'} (Top Level)`
      : (folderPath(snapshot.folders, folderId) ?? '');
  const noun = kind.name;
  const event = (what: string) => (own ? `page.new.${what}` : `plugin.new-item.${what}`);

  const create = () => {
    onClose(false);
    const id = newItem(notes, workspace, folderId, pluginId, kind, { title: name.trim() });
    const asked = description.trim();
    if (!describable || !asked) return;
    // What it should be, on the item as a whole, for the agent it was sent to.
    const note = notes.openNote(id);
    void note.ready
      .then(() => {
        const thread = startNoteThread(note.replica, asked, deviceAuthor(), target);
        if (target) void source?.agentSent(id, thread).catch(() => undefined);
      })
      .finally(() => note.close());
  };

  return (
    <ConfirmDialog
      title={`New ${noun}`}
      className="confirm new-item-dialog"
      dialog={own ? 'newPage' : 'newItem'}
      testId="new-item-dialog"
      onCancel={() => onClose()}
      onSubmit={create}
    >
      <label className="settings-field">
        <span>Name</span>
        <input
          className="input"
          value={name}
          placeholder={`Untitled ${noun}`}
          autoFocus
          maxLength={200}
          data-testid="new-item-name"
          data-event={event('name')}
          onChange={(change) => setName(change.target.value)}
        />
      </label>
      {describable ? (
        <>
          <label className="settings-field">
            <span>Describe It</span>
            <textarea
              className="input new-item-describe"
              value={description}
              rows={4}
              maxLength={MAX_DESCRIPTION}
              placeholder={
                own
                  ? 'A five-day weather forecast for Austin, or a reading list from my Books base'
                  : `What this ${noun.toLowerCase()} should be`
              }
              data-testid="new-item-describe"
              data-event={event('describe')}
              onChange={(change) => setDescription(change.target.value)}
            />
          </label>
          <div className="new-item-send">
            <SendTo value={target} onChange={setTarget} testId="new-item-send-to" draft />
          </div>
        </>
      ) : null}
      <p className="t-help muted" data-testid="new-item-where">
        In <span data-user-text="">{goesIn}</span>.
        {describable
          ? ` Leave it empty for a blank ${noun.toLowerCase()}, or describe it and send it to an agent to build.`
          : ''}
      </p>
      <div className="confirm-actions">
        <button
          data-ui="dismiss"
          type="button"
          className="btn"
          data-event={event('cancel')}
          onClick={() => onClose()}
        >
          Cancel
        </button>
        <button
          data-ui="submit"
          type="submit"
          className="btn primary"
          data-testid="new-item-create"
          data-event={event('create')}
        >
          Create {noun}
        </button>
      </div>
    </ConfirmDialog>
  );
}
