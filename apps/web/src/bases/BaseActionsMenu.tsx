/**
 * Base Actions menu rendered at the tab strip's end (or inline header on narrow screens)
 * (PEN-269, PEN-409).
 */
import { useCommands, useCommandShown } from '../commands';
import { OpenInAppButton } from '../relay';
import { Menu, MenuItem, useNarrowWindow } from '../shell';

export function BaseActionsMenu({
  id,
  pinned,
  canOpenInBrowser,
  onSettings,
  onRename,
}: {
  readonly id: string;
  readonly pinned: boolean;
  readonly canOpenInBrowser: boolean;
  readonly onSettings: () => void;
  readonly onRename: () => void;
}) {
  const commands = useCommands();
  const runCommand = (command: string) => commands.run(command);
  // Set as Homepage while the Homepage plugin is on (PEN-389).
  const homepageShown = useCommandShown('note.setHomepage');
  const phone = useNarrowWindow();
  return (
    <div className="note-actions" data-testid="base-actions">
      <OpenInAppButton id={id} />
      <Menu
        label="Base Actions"
        icon="more"
        iconSize={18}
        data-event="base.actions.open"
        testId="base-menu"
      >
        <MenuItem icon="gear" data-event="base.actions.settings" onClick={onSettings}>
          Base Settings…
        </MenuItem>
        <div className="menu-sep" role="separator" />
        <MenuItem icon="pencil" data-event="base.actions.rename" onClick={onRename}>
          Rename Base
        </MenuItem>
        {/* The panel's tabs (PEN-311 item 11): on a phone, where the strip is hidden. */}
        {phone ? (
          <>
            <MenuItem
              icon="info"
              data-command="note.backlinks"
              onClick={() => runCommand('note.backlinks')}
            >
              View Metadata
            </MenuItem>
            <MenuItem
              icon="comment"
              data-command="note.comments"
              onClick={() => runCommand('note.comments')}
            >
              Comments
            </MenuItem>
            <MenuItem
              icon="history"
              data-command="note.history"
              onClick={() => runCommand('note.history')}
            >
              Version History
            </MenuItem>
          </>
        ) : null}
        <MenuItem
          icon="agentRef"
          data-command="note.copyAgentReference"
          onClick={() => runCommand('note.copyAgentReference')}
        >
          Copy Agent Reference
        </MenuItem>
        <div className="menu-sep" role="separator" />
        <MenuItem
          icon="pin"
          data-command="note.pinQuickAccess"
          onClick={() => runCommand('note.pinQuickAccess')}
        >
          {pinned ? 'Unpin from Quick Access' : 'Pin to Quick Access'}
        </MenuItem>
        {homepageShown ? (
          <MenuItem
            icon="home"
            data-command="note.setHomepage"
            onClick={() => runCommand('note.setHomepage')}
          >
            Set as Homepage
          </MenuItem>
        ) : null}
        <MenuItem
          icon="windowNew"
          data-command="note.openInNewWindow"
          onClick={() => runCommand('note.openInNewWindow')}
        >
          Open in New Window
        </MenuItem>
        {canOpenInBrowser ? (
          <MenuItem
            icon="globe"
            data-command="note.openInBrowser"
            onClick={() => runCommand('note.openInBrowser')}
          >
            Open in Browser
          </MenuItem>
        ) : null}
        <MenuItem icon="folder" data-command="note.move" onClick={() => runCommand('note.move')}>
          Move to Folder…
        </MenuItem>
        <MenuItem
          icon="trash"
          danger
          data-command="note.delete"
          onClick={() => runCommand('note.delete')}
        >
          Move to Trash
        </MenuItem>
      </Menu>
    </div>
  );
}
