/**
 * New <Kind>… for each kind a turned-on plug-in can make (PEN-296 T2), in the sidebar's menus:
 * New Page… for Pages, and a third-party kind's own title.
 */
import { PAGES_ID } from '@penmoss/plugins';
import { MenuItem } from '../shell/Menu';
import { usePluginRegistry } from './use-plugins';
import type { KindManifest } from '@penmoss/plugins';

export function NewItemMenuItems({
  here,
  testId,
  onNew,
}: {
  /** “Here”: the folder menu's wording, New Page Here…. */
  readonly here?: boolean;
  readonly testId: string;
  readonly onNew: (pluginId: string, kind: KindManifest) => void;
}) {
  const registry = usePluginRegistry();
  return (
    <>
      {registry.creatable().map(({ plugin, kind, key }) => {
        const title = kind.new?.title ?? `New ${kind.name}…`;
        const label = here ? title.replace(/…$/, '').concat(' Here…') : title;
        const own = plugin.id === PAGES_ID && kind.id === 'page';
        const testIdOf = `${testId}-${kind.id}`;
        const choose = () => onNew(plugin.id, kind);
        // Pages' New Page… is its command (counted by its run); the rest are tracked here.
        if (own && !here) {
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
              here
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
