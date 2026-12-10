/**
 * Install from GitHub… and Update… (PEN-296 T9). Pick one of your repositories, or paste a
 * repository's address, in the app's picker; Penmoss takes its latest release's
 * `penmoss-plugin.zip`, else its default branch, at most 20 MB; then names what the plugin adds
 * and may reach before it goes into the notebook's `.penmoss/plugins/`, so the notebook's other
 * devices get it too, each off until turned on there. An update that asks for more says so: each
 * device that had it on keeps it paused until it is turned on again. The download is main's (or
 * the relay's): the token never reaches this page.
 */
import { fuzzyMatch } from '@penmoss/core/fuzzy';
import {
  originVersion,
  pluginAdds,
  pluginAsks,
  type PluginRegistry,
  type RegisteredPlugin,
} from '@penmoss/plugins';
import { Icon } from '@penmoss/ui/icons';
import { useEffect, useMemo, useState } from 'react';
import { useTrackedDialog } from '../analytics/dialog';
import { desktop, type FetchedPlugin, type GitHubRepo } from '../desktop/bridge';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { DialogClose } from '../shell/DialogClose';
import { ModalOverlay } from '../shell/ModalOverlay';
import { PickerField, PickerListbox } from '../shell/picker';
import { usePickerList } from '../shell/picker-list';
import type { GitSource } from '../sources/git-source';
import { pushedWords } from '../sources/repo-words';
import { showToast } from '../toasts/toasts';
import { installClash, parseRepo } from '@penmoss/plugins/origin';

/** Where the dialog starts: the picker, or the repository of a plugin to update (Update…). */
export type InstallStart =
  | { readonly at: 'pick' }
  | {
      readonly at: 'repo';
      readonly repo: string;
      readonly plugin: { readonly id: string; readonly name: string };
    };

type Stage =
  | { readonly at: 'pick' }
  | { readonly at: 'loading'; readonly repo: string }
  | { readonly at: 'failed'; readonly repo: string; readonly message: string }
  | { readonly at: 'ready'; readonly repo: string; readonly plugin: FetchedPlugin };

/** A plugin fetched from GitHub as Settings' words take it. */
const asRegistered = (plugin: FetchedPlugin): RegisteredPlugin => ({
  id: plugin.manifest.id,
  manifest: plugin.manifest,
  shipped: false,
  status: 'off',
});

const megabytes = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1048576).toFixed(1)} MB`;

export function InstallFromGitHub({
  source,
  registry,
  start,
  onClose,
  onInstalled,
}: {
  readonly source: GitSource;
  readonly registry: PluginRegistry;
  readonly start: InstallStart;
  readonly onClose: () => void;
  /** A new plugin is in the notebook: Settings asks to turn it on here (PEN-339). */
  readonly onInstalled?: (plugin: RegisteredPlugin) => void;
}) {
  const github = desktop()?.git?.github ?? null;
  const [stage, setStage] = useState<Stage>(
    start.at === 'pick' ? { at: 'pick' } : { at: 'loading', repo: start.repo },
  );
  const reachable = typeof github?.plugin === 'function';
  const repo = stage.at === 'pick' ? null : stage.repo;

  useEffect(() => {
    if (stage.at !== 'loading' || !github?.plugin) return;
    let live = true;
    github.plugin(stage.repo).then(
      (answer) => {
        if (!live) return;
        if (answer?.ok) setStage({ at: 'ready', repo: stage.repo, plugin: answer.value });
        else
          setStage({
            at: 'failed',
            repo: stage.repo,
            message: answer?.error.message ?? 'This app can’t reach GitHub.',
          });
      },
      (error: unknown) =>
        live &&
        setStage({
          at: 'failed',
          repo: stage.repo,
          message: error instanceof Error ? error.message : String(error),
        }),
    );
    return () => {
      live = false;
    };
  }, [stage, github]);

  if (stage.at === 'pick') {
    return (
      <RepoPicker
        onPick={(picked) => setStage({ at: 'loading', repo: picked })}
        onClose={onClose}
      />
    );
  }
  const updating = start.at === 'repo' ? start.plugin : null;
  const shown: Exclude<Stage, { at: 'pick' }> =
    stage.at === 'loading' && !reachable
      ? { at: 'failed', repo: stage.repo, message: 'This app can’t reach GitHub.' }
      : stage.at === 'ready'
        ? refusal(stage, registry, updating)
        : stage;
  if (shown.at !== 'ready') {
    return (
      <ConfirmDialog
        title={updating ? `Update ${updating.name}` : 'Install from GitHub'}
        testId="plugin-install-loading"
        dialog="pluginInstallConfirm"
        onCancel={onClose}
        onSubmit={() => setStage({ at: 'loading', repo: repo! })}
      >
        {shown.at === 'loading' ? (
          <p role="status" data-testid="plugin-install-working">
            Getting the plugin from <span data-user-text="">{repo}</span>…
          </p>
        ) : (
          <p role="alert" className="field-error" data-testid="plugin-install-problem">
            <span data-user-text="">{shown.message}</span>
          </p>
        )}
        <div className="confirm-actions">
          <button
            type="button"
            className="btn"
            data-ui="dismiss"
            data-event="plugin.install.cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn primary"
            data-ui="submit"
            data-event="plugin.install.try-again"
            disabled={shown.at === 'loading'}
          >
            Try Again
          </button>
        </div>
      </ConfirmDialog>
    );
  }
  return (
    <InstallConfirm
      source={source}
      registry={registry}
      plugin={shown.plugin}
      onClose={onClose}
      onInstalled={onInstalled}
    />
  );
}

/**
 * A fetched plugin that may not go into the notebook, as the reason: its id is another's
 * (A1877), or Update… found the repository now holds a plugin with another id.
 */
function refusal(
  stage: Extract<Stage, { at: 'ready' }>,
  registry: PluginRegistry,
  updating: { readonly id: string; readonly name: string } | null,
): Exclude<Stage, { at: 'pick' }> {
  const m = stage.plugin.manifest;
  const message =
    updating && updating.id !== m.id
      ? `github.com/${stage.plugin.origin.repo} now holds ${m.name} (${m.id}), not ${updating.name}. Remove ${updating.name}, then install it.`
      : installClash(registry.get(m.id), stage.plugin.origin);
  return message ? { at: 'failed', repo: stage.repo, message } : stage;
}

/**
 * What it adds and may reach, and where it goes; Install puts it in the notebook. The dialog
 * stays, with a spinner, until it's in (PEN-339); then a new plugin is offered Turn On.
 */
function InstallConfirm({
  source,
  registry,
  plugin,
  onClose,
  onInstalled,
}: {
  readonly source: GitSource;
  readonly registry: PluginRegistry;
  readonly plugin: FetchedPlugin;
  readonly onClose: () => void;
  readonly onInstalled?: ((plugin: RegisteredPlugin) => void) | undefined;
}) {
  const [installing, setInstalling] = useState(false);
  const m = plugin.manifest;
  const there = registry.get(m.id);
  const asks = pluginAsks(asRegistered(plugin));
  const before = there ? new Set(pluginAsks(there)) : null;
  const more = before ? asks.filter((ask) => !before.has(ask)) : [];
  const folder = there?.folder ?? m.id;
  const verb = there ? 'Update' : 'Install';
  const install = () => {
    if (installing) return;
    setInstalling(true);
    source.setPluginFolder(folder, new Map(plugin.files)).then(
      () => {
        onClose();
        if (there || !onInstalled) {
          showToast({
            text: there
              ? `Updated ${m.name} to ${originVersion(plugin.origin)}`
              : `Installed ${m.name}. Turn it on to use it.`,
            tone: 'done',
            testId: 'plugin-installed',
          });
        } else {
          onInstalled(asRegistered(plugin));
        }
      },
      (error: unknown) => {
        onClose();
        showToast({
          text: `Couldn’t ${verb.toLowerCase()} ${m.name}: ${error instanceof Error ? error.message : String(error)}`,
          tone: 'error',
          testId: 'plugin-install-error',
        });
      },
    );
  };
  return (
    <ConfirmDialog
      title={
        <>
          {verb} <span data-user-text="">{m.name}</span>?
        </>
      }
      testId="plugin-install"
      dialog="pluginInstallConfirm"
      onCancel={installing ? () => undefined : onClose}
      onSubmit={install}
    >
      <p className="t-meta" data-user-text="" data-testid="plugin-install-from">
        {m.author} · {originVersion(plugin.origin)} · github.com/{plugin.origin.repo} ·{' '}
        {megabytes(plugin.bytes)}
      </p>
      <p data-user-text="">{m.description}</p>
      <p>
        It adds <span data-user-text="">{pluginAdds(asRegistered(plugin))}</span>.
      </p>
      {asks.length > 0 ? (
        <>
          <p>Once turned on, it may:</p>
          <ul className="plugin-asks" data-testid="plugin-asks">
            {asks.map((ask) => (
              <li key={ask}>{ask}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>It asks for nothing beyond its own items.</p>
      )}
      {more.length > 0 ? (
        <p data-testid="plugin-install-asks-more">
          This version asks for more than before ({more.join(', ')}), so each device that has it on
          pauses it until it’s turned on again there.
        </p>
      ) : null}
      <p className="t-meta">
        {there
          ? 'Every device with this notebook gets the update.'
          : 'It goes into this notebook, so your other devices get it too, each off until turned on there.'}
      </p>
      {installing ? (
        <p role="status" className="plugin-installing" data-testid="plugin-install-working">
          <span className="spinner" aria-hidden="true" />
          {there ? 'Updating' : 'Installing'} <span data-user-text="">{m.name}</span>…
        </p>
      ) : null}
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="plugin.install.cancel"
          disabled={installing}
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          data-ui="submit"
          data-event="plugin.install.confirm"
          disabled={installing}
          autoFocus
        >
          {verb}
        </button>
      </div>
    </ConfirmDialog>
  );
}

type RepoChoice =
  | { readonly kind: 'typed'; readonly repo: string }
  | { readonly kind: 'repo'; readonly repo: GitHubRepo };

/**
 * The repository: one of yours, found by typing part of its name, or any repository's address
 * pasted in the same field. Without a sign-in, the address alone (a public repository).
 */
function RepoPicker({
  onPick,
  onClose,
}: {
  readonly onPick: (repo: string) => void;
  readonly onClose: () => void;
}) {
  const tracked = useTrackedDialog('pluginInstall');
  const [query, setQuery] = useState('');
  const [github] = useState(() => desktop()?.git?.github ?? null);
  const [repos, setRepos] = useState<readonly GitHubRepo[] | null>(() => (github ? null : []));
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!github) return;
    let live = true;
    github.repos().then(
      (answer) => {
        if (!live) return;
        if (answer?.ok) setRepos(answer.value.repos);
        else {
          setRepos([]);
          setNote(answer?.error.message ?? null);
        }
      },
      () => live && setRepos([]),
    );
    return () => {
      live = false;
    };
  }, [github]);
  const items = useMemo<RepoChoice[]>(() => {
    const q = query.trim();
    const typed = parseRepo(q);
    const found = (repos ?? [])
      .filter((repo) => !q || fuzzyMatch(q, repo.fullName, { scattered: false }) !== null)
      .map((repo) => ({ kind: 'repo' as const, repo }));
    const listed =
      typed && found.some((each) => each.repo.fullName.toLowerCase() === typed.toLowerCase());
    return typed && !listed ? [{ kind: 'typed', repo: typed }, ...found] : found;
  }, [repos, query]);
  const [active, setActive] = useState(0);
  const choose = (choice: RepoChoice | undefined) => {
    if (!choice) return;
    tracked.done();
    onPick(choice.kind === 'typed' ? choice.repo : choice.repo.fullName);
  };
  const picker = usePickerList({
    items,
    active,
    setActive,
    onChoose: (index) => choose(items[index]),
    onClose,
  });
  return (
    <ModalOverlay
      testId="plugin-install-picker"
      className="palette"
      label="Install from GitHub"
      onClose={onClose}
    >
      <div className="dlg-search">
        <PickerField
          dialog="pluginInstall"
          picker={picker}
          aria-label="Repository"
          placeholder="Search your repositories, or paste a GitHub address"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
        />
        <DialogClose label="Close Install from GitHub" onClose={onClose} />
      </div>
      <PickerListbox picker={picker} label="Repositories">
        {items.length === 0 ? (
          <p className="dlg-empty" role="status" data-testid="plugin-install-none">
            {repos === null
              ? 'Getting your repositories…'
              : query.trim()
                ? `No repository matches “${query.trim()}”. Paste its address, such as github.com/owner/name.`
                : (note ?? 'Paste a repository’s address, such as github.com/owner/name.')}
          </p>
        ) : (
          items.map((choice, index) => (
            <div
              key={choice.kind === 'typed' ? `typed:${choice.repo}` : choice.repo.fullName}
              {...picker.optionProps(index)}
              className="opt"
              data-event="plugin.install.pick"
              data-testid="plugin-install-repo"
              data-repo={choice.kind === 'typed' ? choice.repo : choice.repo.fullName}
              onClick={() => choose(choice)}
            >
              <span className="oic" aria-hidden="true">
                <Icon name={choice.kind === 'typed' ? 'link' : 'branch'} size={14} />
              </span>
              <span className="ot" data-user-text="">
                {choice.kind === 'typed' ? choice.repo : choice.repo.fullName}
              </span>
              <span className="os">
                {choice.kind === 'typed' ? 'Address' : pushedWords(choice.repo.pushedAt)}
              </span>
            </div>
          ))
        )}
      </PickerListbox>
      <div className="dlg-foot" aria-hidden="true">
        <span className="keys">
          <kbd>↑</kbd>
          <kbd>↓</kbd>
        </span>
        Choose
        <span className="keys">
          <kbd>↵</kbd>
        </span>
        Get Plugin
        <span className="grow" />
        <span className="keys">
          <kbd>Esc</kbd>
        </span>
        Cancel
      </div>
    </ModalOverlay>
  );
}
