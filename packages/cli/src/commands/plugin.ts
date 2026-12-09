/**
 * `penmoss plugin` (PEN-296 T5): the plug-ins of a notebook on this computer's CLI, a device of
 * its own (P4). `list` shows each with its status here; `on` turns one on, allowing what its
 * manifest asks, which it says; `off` turns one off. Penmoss's own are on until turned off; one
 * from the notebook is off until turned on, so a shared notebook can't arrive with its code on.
 */
import { UsageError } from '../args';
import type { Command, Context } from '../command';
import { CliError, EXIT } from '../errors';
import { networkWords, permissionWords, turnOff, turnOn } from '@penmoss/plugins/state';
import type { RegisteredPlugin } from '@penmoss/plugins/registry';

const SUBCOMMANDS = ['list', 'on', 'off'] as const;
type Subcommand = (typeof SUBCOMMANDS)[number];

function plugins(context: Context) {
  const found = context.session?.plugins;
  if (!found) throw new UsageError('this CLI has no plug-ins');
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
        `${row.id}  ${row.name} ${row.version}  ${row.status}${row.shipped ? '  (Penmoss’s own)' : ''}`,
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
      `The notebook has no plug-in ${id}.`,
      'not_found',
      undefined,
      ['List them with: penmoss plugin list'],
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

export const plugin: Command = {
  name: 'plugin',
  onNotebook: 'read',
  summary: 'List the notebook’s plug-ins, and turn them on or off here',
  usage: ['plugin list', 'plugin on <id>', 'plugin off <id>'],
  description: [
    'A plug-in adds a kind of item to a notebook (Pages adds pages), with tools for agents. Penmoss’s own are on until turned off; one kept in the notebook’s .penmoss/plugins/ is off on each computer until turned on there.',
    'Turning one on allows what it asks (reading bases, notes or tags, or reaching named sites), and on lists that. Which are on is kept on this computer only (~/.penmoss/plugins.json), never in the notebook.',
  ],
  flags: [],
  examples: ['penmoss plugin list', 'penmoss plugin on com.example.kanban'],
  async run(context) {
    const [action, id, extra] = context.positionals;
    if (action === undefined) throw new UsageError(`missing what to do: ${SUBCOMMANDS.join(', ')}`);
    if (!(SUBCOMMANDS as readonly string[]).includes(action)) {
      throw new UsageError(`unknown plugin command “${action}” (${SUBCOMMANDS.join(', ')})`);
    }
    if (extra !== undefined || (action === 'list' && id !== undefined)) {
      throw new UsageError(`unexpected argument “${extra ?? id}”`);
    }
    switch (action as Subcommand) {
      case 'list':
        return list(context);
      case 'on':
      case 'off':
        if (id === undefined) throw new UsageError('missing the plug-in’s id');
        return change(context, id, action === 'on');
    }
  },
};
