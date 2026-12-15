/**
 * New <Kind>… for each kind a turned-on plugin can make (PEN-296 T2), in the sidebar's menus:
 * New Page… for Pages, and a third-party kind's own title.
 */
import { PAGES_ID } from '@penmoss/plugins';
import { MenuItem } from '../shell/Menu';
import { usePluginRegistry } from './use-plugins';
import type { KindManifest } from '@penmoss/plugins';

export function NewItemMenuItems({
  here,
  scope = here ? 'folder' : 'notebook',
  testId,
  onNew,
}: {
  /** Short label under a New menu or flyout (PEN-341): the kind's name alone, Page…. */
  readonly here?: boolean;
  /** Where the menu lives: a folder or a notebook's top level. */
  readonly scope?: 'folder' | 'notebook';
  readonly testId: string;
  readonly onNew: (pluginId: string, kind: KindManifest) => void;
}) {
  const registry = usePluginRegistry();
  const folder = scope === 'folder';
  return (
    <>
      {registry.creatable().map(({ plugin, kind, key }) => {
        const title = kind.new?.title ?? `New ${kind.name}…`;
        const label = here ? `${kind.name}…` : title;
        const own = plugin.id === PAGES_ID && kind.id === 'page';
        const testIdOf = `${testId}-${kind.id}`;
        const choose = () => onNew(plugin.id, kind);
        // Pages' New Page… is its command (counted by its run); the rest are tracked here.
        if (own && !folder) {
          return (
            <MenuItem
              key={key}
              icon={kind.icon}
              data-testid={testIdOf}
              data-command="page.new"
              onClick={choose}
            >
              {label}
            </MenuItem>
          );
        }
        return (
          <MenuItem
            key={key}
            icon={kind.icon}
            data-testid={testIdOf}
            data-event={
              folder
                ? own
                  ? 'tree.folder-menu.new-item.page'
                  : 'tree.folder-menu.new-item'
                : 'tree.more.new-item'
            }
            onClick={choose}
          >
            {label}
          </MenuItem>
        );
      })}
    </>
  );
}
