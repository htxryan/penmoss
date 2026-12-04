/**
 * `penmoss import obsidian <vault>` (PEN-208 T5, A1759): an Obsidian vault into a folder named
 * after it in the notebook, as the Mac's File → Import Obsidian Vault… does. Running it again on
 * the same vault adds only the notes added to it since.
 */
import { baseViewsText, leftOutWhy, notAVault, type Vault } from '@penmoss/core/obsidian';
import { counted } from '@penmoss/core/words';
import { UsageError } from '../args';
import type { Command } from '../command';
import { CliError, EXIT } from '../errors';

const SOURCES = ['obsidian'];

export const importCommand: Command = {
  name: 'import',
  onNotebook: 'change',
  summary: 'Bring an Obsidian vault into the notebook',
  usage: ['import obsidian <vault>'],
  description: [
    'Brings the vault’s notes, folders, pictures, files, tags, properties and bases into a new folder named after the vault, its links pointing at the notes they named, and its property types (.obsidian/types.json) into the notebook. Running it again on the same vault adds only the notes and bases added to it since, in the folders made before.',
    'A base’s views Penmoss doesn’t show (List, Map, a plugin’s) are kept for Obsidian. The vault’s other settings (.obsidian), its trash, canvases, bases Penmoss can’t read, notes over 256 KB, files over 50 MB and files no note shows are left out, and listed.',
  ],
  flags: [],
  examples: [
    'penmoss import obsidian ~/Documents/Garden',
    'penmoss import obsidian ~/Garden --notebook work',
  ],
  async run(context) {
    const [source, folder, extra] = context.positionals;
    if (source === undefined || !SOURCES.includes(source)) {
      throw new UsageError(
        source === undefined ? 'missing source: obsidian' : `unknown source “${source}” (obsidian)`,
      );
    }
    if (folder === undefined) throw new UsageError('missing vault (the vault’s folder)');
    if (extra !== undefined) throw new UsageError(`unexpected argument “${extra}”`);
    const { readFolder, readFile } = context.io;
    if (!readFolder || !readFile)
      throw new CliError(EXIT.ERROR, 'This CLI cannot read files here.');
    let listed: Awaited<ReturnType<typeof readFolder>>;
    try {
      listed = await readFolder(folder);
    } catch {
      throw new UsageError(`cannot read the folder “${folder}”`);
    }
    if (!listed.entries.some((entry) => /\.md$/i.test(entry.path) && !entry.path.startsWith('.'))) {
      throw new CliError(EXIT.REFUSED, notAVault(listed.name), 'not_a_vault');
    }
    const base = folder.replace(/[\\/]+$/, '');
    const vault: Vault = {
      name: listed.name,
      entries: listed.entries,
      read: (path) => readFile(`${base}/${path}`),
    };
    const { plan, taken } = await context.write((notebook) => notebook.importObsidian(vault));
    const notes = plan.notes.length;
    const bases = plan.bases.map((base) => ({
      id: base.id,
      title: base.title,
      path: base.path,
      views: base.definition.views.map((view) => view.name),
      notShown: base.notShown,
    }));
    const leftOut = plan.leftOut.map((item) => ({ ...item, why: leftOutWhy(item) }));
    context.emit(
      {
        vault: plan.vault,
        notes,
        bases,
        folders: Object.keys(taken.folders).length,
        files: plan.files.size,
        skipped: plan.skipped,
        unresolved: plan.unresolved,
        leftOut,
      },
      () => [
        notes === 0 && bases.length === 0
          ? `Nothing new in “${plan.vault}”: ${plan.skipped === 1 ? 'its one note was' : `all ${counted(plan.skipped, 'note')} were`} brought in before.`
          : `Imported ${[notes > 0 ? counted(notes, 'note') : '', bases.length > 0 ? counted(bases.length, 'base') : ''].filter(Boolean).join(' and ')} into “${plan.vault}”${plan.files.size > 0 ? `, with ${counted(plan.files.size, 'picture or file', 'pictures and files')}` : ''}.`,
        ...(notes > 0 && plan.skipped > 0
          ? [
              `${counted(plan.skipped, 'note')} brought in before stayed as ${plan.skipped === 1 ? 'it was' : 'they were'}.`,
            ]
          : []),
        ...(plan.unresolved > 0
          ? [
              `${counted(plan.unresolved, 'link')} ${plan.unresolved === 1 ? 'points' : 'point'} at notes that weren’t in the vault; they stay links to notes not made yet.`,
            ]
          : []),
        ...(plan.bases.length > 0
          ? [
              `Bases (${plan.bases.length}):`,
              ...plan.bases.map(
                (base) => `  ${base.path.replace(/\.base$/i, '')}: ${baseViewsText(base)}`,
              ),
            ]
          : []),
        ...(leftOut.length > 0
          ? [
              `Left out (${leftOut.length}):`,
              ...leftOut.map((item) => `  ${item.path}: ${item.why}`),
            ]
          : []),
      ],
    );
  },
};
