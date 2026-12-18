import {
  extractedBody,
  extractTarget,
  replaceExtracted,
  type ExtractTarget,
  type LeaveBehind,
} from '@penmoss/editor';
import { Select } from '@penmoss/ui/controls/Select';
import { useId, useRef, useState } from 'react';
import { useCommands } from '../commands/hooks';
import { useNotes } from '../notes/hooks';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { devicePref, useDevicePref } from '../shell/device-pref';
import { Segmented } from '../shell/Segmented';
import { showToast } from '../toasts/toasts';
import { useWorkspace, useWorkspaceState } from '../workspace/hooks';
import { folderChoices } from '../workspace/model';
import { fillExtracted } from './extract';
import { useFolderTree } from '../workspace/tree';

const LEAVE: ReadonlyArray<{ readonly value: LeaveBehind; readonly label: string }> = [
  { value: 'link', label: 'Link' },
  { value: 'embed', label: 'Embed' },
  { value: 'nothing', label: 'Nothing' },
];

/** What Extract leaves behind, the last chosen on this device (Link until then). */
const leaveBehindPref = devicePref<LeaveBehind>('penmoss.extractLeaves', {
  parse: (stored) => LEAVE.find((each) => each.value === stored)?.value ?? 'link',
  serialise: (value) => value,
});

/**
 * Extract to New Note… (PEN-373, Note Composer): the selection, or the section of the heading the
 * caret is under, goes to a new note named here, in the folder chosen (this note's), and a link,
 * an embed or nothing is left where it was, as one undo step.
 */
export function ExtractDialog({
  noteId,
  onClose,
}: {
  readonly noteId: string;
  readonly onClose: (restoreFocus?: boolean) => void;
}) {
  const commands = useCommands();
  const notes = useNotes();
  const workspace = useWorkspace();
  const { snapshot } = useWorkspaceState();
  const tree = useFolderTree(true).tree;
  const id = useId();
  // The editor, and what is taken, read once as the dialog opens: the selection may move behind it.
  const [opened] = useState(() => {
    const active = commands.editor;
    return { active, target: active ? extractTarget(active.editor.state) : null };
  });
  const editor = useRef(opened.active);
  const target: ExtractTarget | null = opened.target;
  const here = snapshot.notes.find((entry) => entry.id === noteId)?.folderId ?? null;
  const [title, setTitle] = useState(target?.title ?? '');
  const [folderId, setFolderId] = useState<string | null>(here);
  const [leave, setLeave] = useDevicePref(leaveBehindPref);
  const choices = folderChoices(tree);

  const extract = () => {
    const collab = editor.current;
    if (!collab || collab.editor.isDestroyed || !target) {
      onClose();
      return;
    }
    const body = extractedBody(collab.editor.state, target);
    const name = title.replace(/[\r\n]+/g, ' ').trim();
    const made = notes.create(new Date(), { folderId, title: name, focus: false });
    workspace.registerNote(made, folderId);
    void fillExtracted(notes, made, body).catch((error: unknown) =>
      showToast({
        text: `Couldn’t fill the new note: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'error',
        testId: 'extract-error',
      }),
    );
    replaceExtracted(collab.editor, target, { id: made, title: name || 'Untitled' }, leave);
    onClose(false);
    collab.editor.view.focus();
    showToast({
      text: `Extracted to “${name || 'Untitled'}”`,
      tone: 'done',
      testId: 'extract-done',
    });
  };

  return (
    <ConfirmDialog
      title="Extract to New Note"
      className="confirm extract-dialog"
      dialog="extract"
      testId="extract-dialog"
      onCancel={() => onClose()}
      onSubmit={extract}
    >
      <label className="settings-field">
        <span>Title</span>
        <input
          className="input"
          value={title}
          placeholder="Untitled"
          autoFocus
          maxLength={500}
          data-testid="extract-title"
          data-event="extract.title"
          onChange={(change) => setTitle(change.target.value)}
        />
      </label>
      <label className="settings-field">
        <span>Folder</span>
        <Select
          value={folderId ?? ''}
          data-testid="extract-folder"
          data-event="extract.folder"
          onChange={(change) => setFolderId(change.target.value || null)}
        >
          {choices.map((choice) => (
            <option key={choice.id ?? ''} value={choice.id ?? ''}>
              {choice.path}
            </option>
          ))}
        </Select>
      </label>
      <div className="settings-field">
        <span id={`${id}-leave`}>Leave Behind</span>
        <Segmented
          name={`${id}-leave-radio`}
          value={leave}
          options={LEAVE.map((each) => ({ ...each, testId: `extract-leave-${each.value}` }))}
          event="extract.leave"
          labelledBy={`${id}-leave`}
          onChange={setLeave}
        />
      </div>
      <div className="confirm-actions">
        <button
          data-ui="dismiss"
          type="button"
          className="btn"
          data-event="extract.cancel"
          onClick={() => onClose()}
        >
          Cancel
        </button>
        <button
          data-ui="submit"
          type="submit"
          className="btn primary"
          data-testid="extract-submit"
          data-event="extract.submit"
          disabled={!target}
        >
          Extract
        </button>
      </div>
    </ConfirmDialog>
  );
}
