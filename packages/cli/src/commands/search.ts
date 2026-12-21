/** search: searching notes by words and meaning. */
import { UsageError } from '../args';
import type { Command, Context } from '../command';
import { dim, highlight, iso, markdownMarks, when } from '../format';
import { resolveFolder } from '../refs';

const MODES = ['hybrid', 'full-text', 'semantic'];

/** A date (2026-10-01) or time as epoch ms, for the search filters. */
function epoch(context: Context, flag: string): number | undefined {
  const value = context.string(flag);
  if (value === undefined) return undefined;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new UsageError(`--${flag} must be a date such as 2026-10-01`);
  return ms;
}

export const search: Command = {
  name: 'search',
  onNotebook: 'read',
  summary: 'Search notes by their words and their meaning',
  usage: [
    'search <query…> [--mode hybrid|full-text|semantic] [--tag <tag>] [--folder <folder>] [--after <date>] [--before <date>] [--match-case] [--limit <n>]',
  ],
  description: [
    'Searches the notes on this machine. hybrid (the default) finds notes by their words and by their meaning: notes about what you mean, in other words. full-text matches words only ("a phrase", prefix*, -excluded and title:word), and semantic by meaning alone.',
    'Operators narrow the search: path:Projects, file:plan, tag:garden, line:(a b), block:(…), section:(…), task:(…), task-todo:, task-done:, [status] or [status:done], /regex/, and -operator to leave out. Operators alone (no words) list every note they pass.',
    'Semantic search needs its model on this Mac (penmoss models fetch, or the app’s Settings → Semantic Search). Without it hybrid is words only and says so, and semantic is refused (exit 7). While notes are still being indexed, results say how many notes meaning covers so far.',
    'Each result shows the note id, title, when it was last updated, its tags, its description when it has one, and a snippet with the matches.',
  ],
  flags: [
    {
      name: 'mode',
      type: 'string',
      value: 'mode',
      description: 'hybrid (default: words and meaning), full-text (words) or semantic (meaning)',
    },
    {
      name: 'tag',
      type: 'string',
      value: 'tag',
      description: 'Only notes with this tag (nested tags included)',
    },
    {
      name: 'folder',
      type: 'string',
      value: 'folder',
      description: 'Only notes in this folder (path or id) and its subfolders',
    },
    {
      name: 'after',
      type: 'string',
      value: 'date',
      description: 'Only notes edited after this date or time',
    },
    {
      name: 'before',
      type: 'string',
      value: 'date',
      description: 'Only notes edited before this date or time',
    },
    {
      name: 'match-case',
      type: 'boolean',
      description: 'Match words and operator terms as cased',
    },
    {
      name: 'limit',
      type: 'integer',
      value: 'n',
      description: 'At most this many results (default 10, up to 50)',
    },
  ],
  examples: [
    'penmoss search proxmox upgrade',
    'penmoss search "garden plan" --mode full-text --json',
    'penmoss search how do I keep the servers running in a blackout --mode semantic',
    'penmoss search path:Projects task-todo:review',
  ],
  async run(context) {
    const query = context.positionals.join(' ').trim();
    if (!query) throw new UsageError('missing query');
    const mode = context.string('mode') ?? 'hybrid';
    if (!MODES.includes(mode)) throw new UsageError('--mode must be hybrid, full-text or semantic');
    const limit = context.number('limit') ?? 10;
    if (limit > 50) throw new UsageError('--limit must be at most 50');
    const after = epoch(context, 'after');
    const before = epoch(context, 'before');
    if (mode !== 'full-text') await context.session?.useMeaning?.();
    const folderRef = context.string('folder');
    const folder = folderRef === undefined ? undefined : await resolveFolder(context, folderRef);
    const found = await context.read((notebook) =>
      notebook.search({
        q: query,
        mode,
        limit,
        tag: context.string('tag')?.replace(/^#/, '') ?? null,
        folderId: folder ?? null,
        after: after ?? null,
        before: before ?? null,
        ...(context.bool('match-case') ? { matchCase: true } : {}),
      }),
    );
    if (found.notice && !context.json) context.note(found.notice);
    context.emit(
      {
        mode: found.mode,
        results: found.results.map((hit) => ({
          id: hit.id,
          ...(hit.key ? { key: hit.key } : {}),
          title: hit.title,
          snippet: markdownMarks(hit.snippet),
          ...(hit.heading ? { heading: hit.heading } : {}),
          tags: hit.tags,
          ...(hit.description ? { description: hit.description } : {}),
          updatedAt: iso(hit.updatedAt),
          foundBy: hit.sources,
        })),
        ...(found.notice ? { notice: found.notice } : {}),
      },
      () => {
        if (found.results.length === 0) return `No notes found for “${query}”.`;
        const { color } = context;
        return found.results.flatMap((hit) => {
          const tags = hit.tags.length > 0 ? `  ${hit.tags.map((tag) => `#${tag}`).join(' ')}` : '';
          const keyPart = hit.key ? `${hit.key}  ` : '';
          const lines = [
            `${hit.id}  ${keyPart}${highlight(hit.titleHighlighted || hit.title, color)}  ${dim(when(hit.updatedAt), color)}${tags}`,
          ];
          const snippet = highlight(hit.snippet, color).replace(/\s+/g, ' ').trim();
          if (hit.description) lines.push(`    ${dim(hit.description, color)}`);
          if (hit.heading) lines.push(`    ${dim(`§ ${hit.heading}`, color)}`);
          if (snippet) lines.push(`    ${snippet}`);
          return lines;
        });
      },
    );
  },
};
