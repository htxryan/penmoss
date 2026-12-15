import type { KindManifest } from '@penmoss/plugins';
import { NewItemMenuItems } from '../plugins/NewItemMenuItems';
import { MenuItem } from '../shell/Menu';

/**
 * The "New" menu's items (Note, Base, every creatable plugin kind such as Page, and Folder),
 * shared by a folder's right-click New flyout, a folder row's + menu, and a notebook's + menu.
 */
export function NewMenuItems({
  scope,
  testId,
  guidedNewBase,
  onNewNote,
  onNewBase,
  onNewItem,
  onNewFolder,
}: {
  readonly scope: 'folder' | 'notebook';
  readonly testId: string;
  readonly guidedNewBase: boolean;
  readonly onNewNote: () => void;
  readonly onNewBase: () => void;
  readonly onNewItem: (pluginId: string, kind: KindManifest) => void;
  readonly onNewFolder: () => void;
}) {
  const folder = scope === 'folder';
  return (
    <>
      <MenuItem
        icon="file"
        data-testid={`${testId}-note`}
        data-event={folder ? 'tree.folder-menu.new-note' : 'tree.new-note'}
        onClick={onNewNote}
      >
        Note
      </MenuItem>
      {folder ? (
        <MenuItem
          icon="base"
          data-testid={`${testId}-base`}
          data-event="tree.folder-menu.new-base"
          onClick={onNewBase}
        >
          {guidedNewBase ? 'Base…' : 'Base'}
        </MenuItem>
      ) : (
        <MenuItem
          icon="base"
          data-testid={`${testId}-base`}
          data-command="base.new"
          onClick={onNewBase}
        >
          {guidedNewBase ? 'Base…' : 'Base'}
        </MenuItem>
      )}
      <NewItemMenuItems here scope={scope} testId={testId} onNew={onNewItem} />
      <MenuItem
        icon="folderPlus"
        data-testid={`${testId}-folder`}
        data-event={folder ? 'tree.folder-menu.new-folder' : 'tree.more.new-folder'}
        onClick={onNewFolder}
      >
        Folder
      </MenuItem>
    </>
  );
}
