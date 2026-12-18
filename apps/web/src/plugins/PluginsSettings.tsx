/**
 * Settings → Plugins (PEN-296 T2, A1810): each notebook's plugins on this device. Every plugin,
 * shipped with the app or in the notebook's `.penmoss/plugins/`, is off until turned on, which
 * names what it adds and may reach first; a plugin's own settings are the notebook's. Remove… takes a notebook plugin's
 * folder out of the notebook, on every device. `/settings/plugins/<notebook id>` shows that
 * notebook alone.
 */
import { appWide } from '@penmoss/core/plugin-features';
import {
  isNewer,
  originVersion,
  pluginAdds,
  pluginAsks,
  type BrokenPlugin,
  type PluginOrigin,
  type RegisteredPlugin,
} from '@penmoss/plugins';
import { pluginSettingKey } from '@penmoss/core/settings';
import { Icon } from '@penmoss/ui/icons';
import { Select } from '@penmoss/ui/controls/Select';
import { Fragment, useId, useState, useSyncExternalStore } from 'react';
import { SettingsHeader } from '../pages/SettingsHeader';
import { GroupHead, SettingRow, Switch } from '../pages/settings-rows';
import { settingId } from '../pages/settings-index';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { showToast } from '../toasts/toasts';
import { useAllSources, useGitInfo } from '../sources/hooks';
import type { GitSource } from '../sources/git-source';
import { desktop } from '../desktop/bridge';
import { InstallFromGitHub, type InstallStart } from './InstallFromGitHub';
import { pluginValues, setPluginValue } from './plugin-services';
import { plugins } from './service';
import { setSamePlugins, useSamePluginsChoice } from './same-plugins';
import { TurnOnDialog } from './TurnOnDialog';
import { usePluginRegistry } from './use-plugins';
import './plugins.css';

export function PluginsSettings({ item }: { readonly item?: string | undefined }) {
  const id = useId();
  const { all, journal } = useAllSources();
  const same = useSamePluginsChoice();
  const several = all.length > 1;
  // Same Plugins (PEN-338): the primary's plugins are every notebook's, so they alone show.
  const shown = same && several && journal ? [journal] : all;
  const asked = item ? shown.filter((source) => source.id === item) : shown;
  // Another notebook's link, with Same Plugins on, shows the plugins it uses: the primary's.
  const sources =
    item && asked.length === 0 && shown !== all && all.some((source) => source.id === item)
      ? shown
      : asked;
  return (
    <section
      className="settings-section"
      aria-labelledby={`${id}-h`}
      data-testid="plugins-settings"
    >
      <SettingsHeader id={`${id}-h`} title="Plugins" />
      {several && journal ? <SamePluginsRow primary={journal} on={same} /> : null}
      {sources.length === 0 ? (
        <p className="muted">{item ? 'That notebook isn’t here.' : 'No notebooks here yet.'}</p>
      ) : (
        sources.map((source) => (
          <NotebookPlugins
            key={source.id}
            source={source}
            named={several}
            every={same && several}
            primary={source.id === journal?.id}
          />
        ))
      )}
    </section>
  );
}

/**
 * Same Plugins in Every Notebook (PEN-338), this Mac's choice: on, every notebook takes the
 * primary's plugins; off, each notebook's are set on their own.
 */
function SamePluginsRow({ primary, on }: { readonly primary: GitSource; readonly on: boolean }) {
  const id = useId();
  const name = useGitInfo(primary).name;
  return (
    <div className="settings-group">
      <SettingRow
        setting={settingId('Same Plugins in Every Notebook')}
        label="Same Plugins in Every Notebook"
        labelFor={`${id}-same`}
        help={`Every notebook uses ${name}’s plugins.`}
        testId="plugins-same-row"
        scope
      >
        <Switch
          id={`${id}-same`}
          checked={on}
          data-event="settings.plugins.same-everywhere"
          data-testid="plugins-same"
          onChange={(event) => setSamePlugins(event.target.checked)}
        />
      </SettingRow>
    </div>
  );
}

function NotebookPlugins({
  source,
  named,
  every,
  primary,
}: {
  readonly source: GitSource;
  readonly named: boolean;
  /** Same Plugins is on: this, the primary's, is every notebook's (PEN-338). */
  readonly every: boolean;
  /** The Primary Notebook: the plugins of the whole app's features show only under it (PEN-389). */
  readonly primary: boolean;
}) {
  const info = useGitInfo(source);
  const registry = usePluginRegistry(source.id);
  const listed = registry.plugins.filter(
    (plugin) => primary || !appWide(plugin.manifest.features),
  );
  const headId = useId();
  const addId = useId();
  const [asking, setAsking] = useState<RegisteredPlugin | null>(null);
  const [removing, setRemoving] = useState<{ folder: string; name: string; id?: string } | null>(
    null,
  );
  const [installing, setInstalling] = useState<InstallStart | null>(null);
  /** Check for Updates' answer: each plugin from GitHub with a newer release, by id. */
  const [updates, setUpdates] = useState<ReadonlyMap<string, PluginOrigin> | null>(null);
  const [checking, setChecking] = useState(false);
  const github = desktop()?.git?.github;
  const fromGitHub = registry.plugins.filter((plugin) => plugin.origin);
  const checkForUpdates = async () => {
    if (!github?.pluginLatest) return;
    setChecking(true);
    const found = new Map<string, PluginOrigin>();
    const failed: string[] = [];
    for (const plugin of fromGitHub) {
      const answer = await github.pluginLatest(plugin.origin!.repo).catch(() => null);
      if (!answer?.ok) failed.push(plugin.manifest.name);
      else if (isNewer(plugin.origin!, answer.value)) found.set(plugin.id, answer.value);
    }
    setChecking(false);
    setUpdates(found);
    showToast({
      text:
        failed.length > 0
          ? `Couldn’t check ${failed.join(', ')}: GitHub didn’t answer.`
          : found.size === 0
            ? 'Every plugin from GitHub is up to date.'
            : `${found.size === 1 ? 'An update is' : `${found.size} updates are`} ready.`,
      tone: failed.length > 0 ? 'error' : 'done',
      testId: 'plugin-updates-checked',
    });
  };
  return (
    <div data-testid="plugins-notebook" data-notebook={source.id}>
      <GroupHead scope id={headId}>
        {every ? (
          'Every Notebook'
        ) : named ? (
          <span data-user-text="">{info.name}</span>
        ) : (
          'In This Notebook'
        )}
      </GroupHead>
      <div className="settings-group" role="group" aria-labelledby={headId}>
        {listed.map((plugin) => (
          <Fragment key={plugin.id}>
            <PluginRow
              plugin={plugin}
              update={readyUpdate(plugin, updates)}
              onUpdate={() =>
                setInstalling({
                  at: 'repo',
                  repo: plugin.origin!.repo,
                  plugin: { id: plugin.id, name: plugin.manifest.name },
                })
              }
              onTurnOn={() => setAsking(plugin)}
              onTurnOff={() => plugins.turnOff(source.id, plugin.id)}
              onRemove={
                plugin.folder
                  ? () =>
                      setRemoving({
                        folder: plugin.folder!,
                        name: plugin.manifest.name,
                        id: plugin.id,
                      })
                  : null
              }
            />
            {plugin.status === 'on' ? <PluginSettingRows source={source} plugin={plugin} /> : null}
          </Fragment>
        ))}
        {registry.broken.map((broken) => (
          <BrokenRow
            key={broken.folder}
            broken={broken}
            onRemove={() => setRemoving({ folder: broken.folder, name: broken.folder })}
          />
        ))}
      </div>
      {github?.plugin ? (
        <>
          <GroupHead id={addId}>Add a Plugin</GroupHead>
          <div className="settings-group" role="group" aria-labelledby={addId}>
            <SettingRow
              setting={settingId('From GitHub')}
              testId="plugin-install-row"
              label="From GitHub"
              help="Copies a plugin’s latest release into this notebook, so your other devices get it too."
            >
              <button
                type="button"
                className="btn"
                data-ui="menu"
                aria-haspopup="dialog"
                data-event="settings.plugins.install-from-github"
                data-testid="plugin-install-from-github"
                onClick={() => setInstalling({ at: 'pick' })}
              >
                Install from GitHub…
              </button>
            </SettingRow>
            {fromGitHub.length > 0 ? (
              <SettingRow
                setting={settingId('Plugin Updates')}
                testId="plugin-updates-row"
                label="Plugin Updates"
                help="Compares each plugin installed from GitHub with its latest release."
              >
                <button
                  type="button"
                  className="btn"
                  data-ui="submit"
                  data-event="settings.plugins.check-for-updates"
                  data-testid="plugin-check-for-updates"
                  disabled={checking}
                  onClick={() => void checkForUpdates()}
                >
                  {checking ? 'Checking…' : 'Check for Updates'}
                </button>
              </SettingRow>
            ) : null}
          </div>
        </>
      ) : null}
      <p className="muted plugins-note">
        Plugins in the notebook’s .penmoss/plugins folder show here on every device, each off until
        turned on.
      </p>
      {installing ? (
        <InstallFromGitHub
          source={source}
          registry={registry}
          start={installing}
          onClose={() => setInstalling(null)}
          onInstalled={setAsking}
        />
      ) : null}
      {asking ? (
        <TurnOnDialog notebookId={source.id} plugin={asking} onClose={() => setAsking(null)} />
      ) : null}
      {removing ? (
        <RemoveDialog
          name={removing.name}
          folder={removing.folder}
          primary={every ? info.name : null}
          onCancel={() => setRemoving(null)}
          onRemove={() => {
            const { folder, id } = removing;
            setRemoving(null);
            source.setPluginFolder(folder, null).then(
              () => {
                if (id) plugins.forget(source.id, id);
                showToast({
                  text: `Removed ${removing.name}`,
                  tone: 'done',
                  testId: 'plugin-removed',
                });
              },
              (error: unknown) =>
                showToast({
                  text: `Couldn’t remove ${removing.name}: ${error instanceof Error ? error.message : String(error)}`,
                  tone: 'error',
                  testId: 'plugin-remove-error',
                }),
            );
          }}
        />
      ) : null}
    </div>
  );
}

function PluginRow({
  plugin,
  update,
  onUpdate,
  onTurnOn,
  onTurnOff,
  onRemove,
}: {
  readonly plugin: RegisteredPlugin;
  /** A newer release Check for Updates found. */
  readonly update: PluginOrigin | null;
  readonly onUpdate: () => void;
  readonly onTurnOn: () => void;
  readonly onTurnOff: () => void;
  readonly onRemove: (() => void) | null;
}) {
  const m = plugin.manifest;
  const labelId = useId();
  const asks = pluginAsks(plugin);
  const on = plugin.status === 'on';
  return (
    <SettingRow
      setting={settingId(m.name)}
      testId={`plugin-row-${m.id}`}
      data-status={plugin.status}
      label={
        <span className="plugin-name">
          <Icon name={m.kinds[0]?.icon ?? 'plugin'} size={16} />
          <span data-user-text="">{m.name}</span>
        </span>
      }
      labelId={labelId}
      help={
        <>
          <span data-user-text="">{m.description}</span>
          {/* A built-in plugin says only what it is (PEN-340): where it's from and what it adds are noise. */}
          {plugin.shipped ? null : (
            <>
              {' '}
              From <span data-user-text="">{m.author}</span>,{' '}
              {plugin.origin ? (
                <span data-user-text="" data-testid="plugin-origin">
                  {originVersion(plugin.origin)}, github.com/{plugin.origin.repo}
                </span>
              ) : (
                m.version
              )}
              . Adds <span data-user-text="">{pluginAdds(plugin)}</span>.
            </>
          )}
        </>
      }
      extra={
        <>
          {asks.length > 0 && !plugin.shipped ? (
            <span className="settings-row-note">May: {asks.join(', ')}.</span>
          ) : null}
          {update ? (
            <span className="settings-row-note" role="status" data-testid="plugin-update-ready">
              {originVersion(update)} is ready.
            </span>
          ) : null}
          {plugin.status === 'paused' ? (
            <span className="settings-row-note" role="status" data-testid="plugin-paused">
              Paused: it now asks for more than it was allowed. Turn it on again to allow it.
            </span>
          ) : null}
        </>
      }
    >
      {update ? (
        <button
          type="button"
          className="btn"
          data-ui="menu"
          aria-haspopup="dialog"
          data-event="settings.plugins.update"
          data-testid="plugin-update"
          onClick={onUpdate}
        >
          Update…
        </button>
      ) : null}
      {onRemove ? (
        <button
          type="button"
          className="btn"
          data-ui="menu"
          aria-haspopup="dialog"
          data-event="settings.plugins.remove"
          data-testid="plugin-remove"
          onClick={onRemove}
        >
          Remove…
        </button>
      ) : null}
      <Switch
        aria-labelledby={labelId}
        data-event="settings.plugins.toggle"
        data-testid="plugin-switch"
        checked={on}
        onChange={(event) => {
          if (event.currentTarget.checked) onTurnOn();
          else onTurnOff();
        }}
      />
    </SettingRow>
  );
}

/**
 * A plugin's own settings (API 2), under it while it's on: the notebook's choices, the same on
 * every device of it, which the plugin reads when it next answers.
 */
function PluginSettingRows({
  source,
  plugin,
}: {
  readonly source: GitSource;
  readonly plugin: RegisteredPlugin;
}) {
  const id = useId();
  useSyncExternalStore(
    source.workspace.subscribe,
    () => source.workspace.settings()[pluginSettingKey(plugin.id)],
  );
  const values = pluginValues(source, plugin);
  return plugin.manifest.settings.map((setting) => {
    const control = `${id}-${setting.id}`;
    const value = values[setting.id];
    return (
      <SettingRow
        key={setting.id}
        setting={settingId(`${plugin.manifest.name} ${setting.title}`)}
        testId={`plugin-setting-${plugin.id}-${setting.id}`}
        data-plugin-setting=""
        label={<span data-user-text="">{setting.title}</span>}
        labelFor={control}
        help={setting.help ? <span data-user-text="">{setting.help}</span> : undefined}
      >
        {setting.type === 'toggle' ? (
          <Switch
            id={control}
            checked={value === true}
            data-event="settings.plugins.setting"
            onChange={(event) => setPluginValue(source, plugin, setting.id, event.target.checked)}
          />
        ) : (
          <Select
            id={control}
            data-event="settings.plugins.setting"
            value={String(value)}
            onChange={(event) => setPluginValue(source, plugin, setting.id, event.target.value)}
          >
            {setting.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.title}
              </option>
            ))}
          </Select>
        )}
      </SettingRow>
    );
  });
}

function BrokenRow({
  broken,
  onRemove,
}: {
  readonly broken: BrokenPlugin;
  readonly onRemove: () => void;
}) {
  return (
    <SettingRow
      setting={`plugin-folder-${settingId(broken.folder)}`}
      testId={`plugin-broken-${broken.folder}`}
      label={
        <span className="plugin-name">
          <Icon name="warning" size={16} />
          <span data-user-text="">{broken.folder}</span>
        </span>
      }
      help="Can’t load: its penmoss-plugin.json needs fixing."
      extra={
        <ul className="settings-row-note plugin-problems">
          {broken.problems.map((problem) => (
            <li key={`${problem.field}:${problem.message}`} data-user-text="">
              {problem.field}: {problem.message}
            </li>
          ))}
        </ul>
      }
    >
      <button
        type="button"
        className="btn"
        data-ui="menu"
        aria-haspopup="dialog"
        data-event="settings.plugins.remove"
        data-testid="plugin-remove"
        onClick={onRemove}
      >
        Remove…
      </button>
    </SettingRow>
  );
}

function RemoveDialog({
  name,
  folder,
  primary,
  onCancel,
  onRemove,
}: {
  readonly name: string;
  readonly folder: string;
  /** Same Plugins is on: the primary notebook it leaves; the others keep their copies (A1879). */
  readonly primary: string | null;
  readonly onCancel: () => void;
  readonly onRemove: () => void;
}) {
  return (
    <ConfirmDialog
      title={
        <>
          Remove <span data-user-text="">{name}</span>?
        </>
      }
      testId="plugin-remove-dialog"
      dialog="pluginRemove"
      onCancel={onCancel}
      onSubmit={onRemove}
    >
      {primary === null ? (
        <p>
          Its folder, <span data-user-text="">.penmoss/plugins/{folder}</span>, leaves the notebook
          on every device. Anything made with it stays in your notebook, and opens again if you add
          it back.
        </p>
      ) : (
        <p data-testid="plugin-remove-primary">
          Its folder, <span data-user-text="">.penmoss/plugins/{folder}</span>, leaves{' '}
          <span data-user-text="">{primary}</span> on every device. Your other notebooks keep their
          copies. Anything made with it stays, and opens again if you add it back.
        </p>
      )}
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="plugin.remove.cancel"
          onClick={onCancel}
          autoFocus
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn danger-fill"
          data-ui="submit"
          data-event="plugin.remove.confirm"
        >
          Remove
        </button>
      </div>
    </ConfirmDialog>
  );
}

/**
 * The newer version Check for Updates found for `plugin`, while it is still newer than what the
 * notebook has: an update installed here or on another device puts the note away by itself.
 */
function readyUpdate(
  plugin: RegisteredPlugin,
  updates: ReadonlyMap<string, PluginOrigin> | null,
): PluginOrigin | null {
  const latest = updates?.get(plugin.id);
  return latest && plugin.origin && isNewer(plugin.origin, latest) ? latest : null;
}
