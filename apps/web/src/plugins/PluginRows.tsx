/**
 * What a plugin adds and may reach, as rows (PEN-331, Ryan's option C, "Rows That Explain"):
 * Turn On… and Install from GitHub… list each kind, block type, command, panel and agent tool,
 * then each permission and site, with an icon, its name and where it shows or what it reaches.
 * The words are `@penmoss/plugins`' (`pluginAddRows`, `pluginAskRows`), as Android's are.
 */
import {
  pluginAddRows,
  pluginAskRows,
  type RegisteredPlugin,
  type TurnOnRow,
} from '@penmoss/plugins';
import { Icon, ICON_NAMES, type IconName } from '@penmoss/ui/icons';

const known = new Set<string>(ICON_NAMES);
const iconOf = (name: string): IconName => (known.has(name) ? (name as IconName) : 'plugin');

function Rows({ rows, testId }: { readonly rows: readonly TurnOnRow[]; readonly testId: string }) {
  return (
    <ul className="plugin-rows" data-testid={testId}>
      {rows.map((row) => (
        <li key={`${row.icon}:${row.name}`} className="plugin-row">
          <Icon name={iconOf(row.icon)} size={16} />
          <span className="plugin-row-words">
            <span className="plugin-row-name" data-user-text="">
              {row.name}
            </span>
            <span className="plugin-row-detail t-meta" data-user-text="">
              {row.detail}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function PluginRows({ plugin }: { readonly plugin: RegisteredPlugin }) {
  const adds = pluginAddRows(plugin);
  const asks = pluginAskRows(plugin);
  return (
    <>
      {adds.length > 0 ? (
        <>
          <h3 className="plugin-rows-heading t-meta">Adds</h3>
          <Rows rows={adds} testId="plugin-adds" />
        </>
      ) : null}
      {asks.length > 0 ? (
        <>
          <h3 className="plugin-rows-heading t-meta">May</h3>
          <Rows rows={asks} testId="plugin-asks" />
        </>
      ) : (
        <p className="t-meta">It asks for nothing beyond its own items.</p>
      )}
    </>
  );
}
