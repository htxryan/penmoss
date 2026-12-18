/**
 * `penmoss plugin` (PEN-296 T5): the plugins of a notebook on this computer's CLI, a device of
 * its own (P4). `list` shows each with its status here; `on` turns one on, allowing what its
 * manifest asks, which it says; `off` turns one off. Penmoss's own are on until turned off; one
 * from the notebook is off until turned on, so a shared notebook can't arrive with its code on.
 * `install` takes one from GitHub into the notebook, as the apps' Install from GitHub… does
 * (T9), and `remove` takes one out.
 */
import { UsageError } from '../args';
import type { Command, Context } from '../command';
import { CliError, EXIT } from '../errors';
import { networkWords, permissionWords, turnOff, turnOn } from '@penmoss/plugins/state';
import type { RegisteredPlugin } from '@penmoss/plugins/registry';
import { installClash, originVersion } from '@penmoss/plugins/origin';
import { GitHubBrowse, type BrowseError } from '@penmoss/git-notebook/github-browse';

const SUBCOMMANDS = ['ls', 'on', 'off', 'install', 'rm'] as const;
/** The verbs every group uses (B9): the older names still work. */
const ALIASES: Readonly<Record<string, Subcommand>> = { list: 'ls', remove: 'rm' };
type Subcommand = (typeof SUBCOMMANDS)[number];

function plugins(context: Context) {
  const found = context.session?.plugins;
  if (!found) throw new UsageError('this CLI has no plugins');
  return found;
}

function asks(plugin: RegisteredPlugin): string[] {
  return [
    ...plugin.manifest.permissions.map((each) => permissionWords(each)),
    ...plugin.manifest.network.map((each) => networkWords(each)),
  ];
}

async function list(context: Context): Promise<void> {
  const registry = await plugins(context).registry();
  const rows = registry.plugins.map((plugin) => ({
    id: plugin.id,
    name: plugin.manifest.name,
    version: plugin.manifest.version,
    shipped: plugin.shipped,
    status: plugin.status,
    from: plugin.origin
      ? `github.com/${plugin.origin.repo}, ${originVersion(plugin.origin)}`
      : null,
    kinds: plugin.manifest.kinds.map((kind) => kind.name),
    asks: asks(plugin),
  }));
  const broken = registry.broken.map((each) => ({
    folder: each.folder,
    problems: each.problems.map((problem) => `${problem.field}: ${problem.message}`),
  }));
  context.emit({ plugins: rows, broken }, () => [
    ...rows.map(
      (row) =>
        `${row.id}  ${row.name} ${row.version}  ${row.status}${row.shipped ? '  (Penmoss’s own)' : ''}${row.from ? `  (${row.from})` : ''}`,
    ),
    ...broken.map(
      (each) => `.penmoss/plugins/${each.folder}  can’t load: ${each.problems.join('; ')}`,
    ),
  ]);
}

async function change(context: Context, id: string, on: boolean): Promise<void> {
  const handle = plugins(context);
  const plugin = (await handle.registry()).get(id);
  if (!plugin) {
    throw new CliError(
      EXIT.NOT_FOUND,
      `The notebook has no plugin ${id}.`,
      'not_found',
      undefined,
      ['List them with: penmoss plugin ls'],
    );
  }
  await handle.change((states) => (on ? turnOn(states, plugin.manifest) : turnOff(states, id)));
  const allowed = on ? asks(plugin) : [];
  context.emit({ id, on, allowed }, () =>
    on
      ? [
          `Turned on ${plugin.manifest.name} for this notebook on this computer.`,
          ...(allowed.length > 0 ? [`Allowed: ${allowed.join(', ')}.`] : []),
        ]
      : `Turned off ${plugin.manifest.name} for this notebook on this computer.`,
  );
}

/** GitHub's API: api.github.com, or a suite's stand-in on this machine (PENMOSS_TEST_GITHUB_API). */
function githubApi(env: Readonly<Record<string, string | undefined>>): string | null {
  const test = env['PENMOSS_TEST_GITHUB_API'];
  if (!test) return null;
  const url = URL.canParse(test) ? new URL(test) : null;
  if (
    !url ||
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  ) {
    throw new UsageError('PENMOSS_TEST_GITHUB_API must be an http address on this machine');
  }
  return url.origin;
}

function refused(error: BrowseError, repo: string): CliError {
  const code = error.reason === 'not_found' ? EXIT.NOT_FOUND : EXIT.ERROR;
  return new CliError(code, error.message, `plugin_${error.reason}`, undefined, [
    `Repository: ${repo}`,
  ]);
}

async function install(context: Context, repo: string): Promise<void> {
  const handle = plugins(context);
  const github = new GitHubBrowse({
    fetch: (url, init) => globalThis.fetch(url, init),
    api: githubApi(context.io.env),
  });
  // The notebook's own token when it is on github.com; a token GitHub refuses, or none, reads a
  // public repository without one.
  let token = await handle.githubToken();
  let offer = await github.pluginOffer(token, repo);
  if (!offer.ok && token !== null && offer.error.reason === 'unauthorized') {
    token = null;
    offer = await github.pluginOffer(null, repo);
  }
  if (!offer.ok) throw refused(offer.error, repo);
  const fetched = await github.plugin(token, offer.value);
  if (!fetched.ok) throw refused(fetched.error, repo);
  const plugin = fetched.value;
  const registry = await handle.registry();
  const there = registry.get(plugin.manifest.id);
  const clash = installClash(there, plugin.origin);
  if (clash) throw new CliError(EXIT.ERROR, clash, 'plugin_clash');
  const folder = there?.folder ?? plugin.manifest.id;
  await handle.setFolder(folder, plugin.files);
  const registered = {
    ...(there ?? {}),
    id: plugin.manifest.id,
    manifest: plugin.manifest,
    shipped: false,
    status: 'off' as const,
  };
  const now = asks(registered);
  const before = there ? new Set(asks(there)) : null;
  const more = before ? now.filter((ask) => !before.has(ask)) : [];
  const version = originVersion(plugin.origin);
  const result = {
    id: plugin.manifest.id,
    name: plugin.manifest.name,
    folder,
    version,
    repo: plugin.origin.repo,
    update: there !== undefined,
    asks: now,
    more,
  };
  context.emit(result, () => [
    there
      ? `Updated ${plugin.manifest.name} to ${version} from github.com/${plugin.origin.repo}.`
      : `Installed ${plugin.manifest.name} ${version} from github.com/${plugin.origin.repo} into the notebook.`,
    ...(now.length > 0 ? [`Once on, it may: ${now.join(', ')}.`] : []),
    ...(more.length > 0
      ? [
          `This version asks for more (${more.join(', ')}): each device that has it on pauses it until it’s turned on again there.`,
        ]
      : []),
    ...(there && there.status === 'on' && more.length === 0
      ? []
      : [`Turn it on here with: penmoss plugin on ${plugin.manifest.id}`]),
  ]);
}

async function remove(context: Context, id: string): Promise<void> {
  const handle = plugins(context);
  const registry = await handle.registry();
  const found = registry.get(id);
  if (found?.shipped) {
    throw new CliError(
      EXIT.ERROR,
      `${found.manifest.name} comes with Penmoss, so it can’t be removed. Turn it off instead: penmoss plugin off ${id}`,
      'plugin_shipped',
    );
  }
  // A plugin by its id, or a folder that can't load by its folder's name.
  const folder = found?.folder ?? registry.broken.find((each) => each.folder === id)?.folder;
  if (!folder) {
    throw new CliError(
      EXIT.NOT_FOUND,
      `The notebook has no plugin ${id}.`,
      'not_found',
      undefined,
      ['List them with: penmoss plugin ls'],
    );
  }
  await handle.setFolder(folder, null);
  const name = found?.manifest.name ?? folder;
  context.emit(
    { id, folder, removed: true },
    () => `Removed ${name} from the notebook, so from every device that has it.`,
  );
}

export const plugin: Command = {
  name: 'plugin',
  onNotebook: 'read',
  // Install and remove change the notebook, so they sync after; list, on and off don't.
  changes: ([action]) => action === 'install' || action === 'rm' || action === 'remove',
  summary: 'List the notebook’s plugins, turn them on or off here, install or remove them',
  usage: [
    'plugin ls',
    'plugin on <id>',
    'plugin off <id>',
    'plugin install <owner/name or GitHub address>',
    'plugin rm <id>',
  ],
  description: [
    'A plugin adds a kind of item to a notebook (Pages adds pages), with tools for agents. Penmoss’s own are on until turned off; one kept in the notebook’s .penmoss/plugins/ is off on each computer until turned on there.',
    'Turning one on allows what it asks (reading bases, notes or tags, or reaching named sites), and on lists that. Which are on is kept on this computer only (~/.penmoss/plugins.json), never in the notebook.',
    'install takes a GitHub repository’s latest release’s penmoss-plugin.zip, else its default branch, at most 20 MB, into the notebook’s .penmoss/plugins/, off on each device until turned on there. Installing one the notebook has updates it; a version that asks for more is paused where it was on. A github.com notebook’s token reads private repositories; others are read without one.',
  ],
  flags: [],
  examples: [
    'penmoss plugin ls',
    'penmoss plugin on com.example.kanban',
    'penmoss plugin install github.com/example/kanban',
  ],
  async run(context) {
    const [given, id, extra] = context.positionals;
    const action = given === undefined ? undefined : (ALIASES[given] ?? given);
    if (action === undefined) throw new UsageError(`missing what to do: ${SUBCOMMANDS.join(', ')}`);
    if (!(SUBCOMMANDS as readonly string[]).includes(action)) {
      throw new UsageError(`unknown plugin command “${action}” (${SUBCOMMANDS.join(', ')})`);
    }
    if (extra !== undefined || (action === 'ls' && id !== undefined)) {
      throw new UsageError(`unexpected argument “${extra ?? id}”`);
    }
    switch (action as Subcommand) {
      case 'ls':
        return list(context);
      case 'on':
      case 'off':
        if (id === undefined) throw new UsageError('missing the plugin’s id');
        return change(context, id, action === 'on');
      case 'install':
        if (id === undefined)
          throw new UsageError('missing the repository (owner/name or its address)');
        return install(context, id);
      case 'rm':
        if (id === undefined) throw new UsageError('missing the plugin’s id');
        return remove(context, id);
    }
  },
};
