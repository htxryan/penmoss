/**
 * Every Penmoss feature, once: the brochure's All Features page (src/pages/features.astro) and the
 * docs home's Features table (src/components/docs/FeaturesGrid.astro) both draw this list, so the
 * two never disagree. Each feature links to the docs page or heading that explains it, and says
 * where it works, checked against the shipped apps.
 */
import type { IconName } from '../icons';

export const PLATFORMS = [
  { id: 'mac', name: 'Mac', prose: 'the Mac' },
  { id: 'android', name: 'Android', prose: 'Android' },
  { id: 'browser', name: 'Browser', prose: 'a browser' },
  { id: 'claude', name: 'Claude via relay', prose: 'Claude' },
] as const;

export type Platform = (typeof PLATFORMS)[number]['id'];

/**
 * How a feature works on one platform: it does, it doesn't yet, or it doesn't apply there; or it
 * does with a footnote; or only partly, in words that say what part.
 */
export type Support = 'yes' | 'no' | 'n/a' | { note: string } | { part: string };

interface Feature {
  title: string;
  /** The docs page, or a heading on it, that explains the feature. */
  href: string;
  /** One or two sentences, plain text. */
  body: string;
  where: Record<Platform, Support>;
}

export interface FeatureGroup {
  /** The brochure section's anchor. */
  id: string;
  title: string;
  /** The brochure's line under the title; trusted HTML written here. */
  lede: string;
  icon: IconName;
  features: Feature[];
}

const yes = 'yes';
const no = 'no';
const na = 'n/a';
const note = (text: string): Support => ({ note: text });
const part = (text: string): Support => ({ part: text });

/** `where` in the table's column order: Mac, Android, Browser, Claude. */
function feature(
  title: string,
  href: string,
  body: string,
  [mac, android, browser, claude]: [Support, Support, Support, Support],
): Feature {
  return { title, href, body, where: { mac, android, browser, claude } };
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    id: 'git',
    title: 'Your notes, your git repo',
    lede: 'No Penmoss server and no account. Notes live in a git repository you choose.',
    icon: 'git',
    features: [
      feature(
        'Plain markdown in your own repository',
        '/docs/git/',
        'Every note is a markdown file in a git repository you choose: GitHub, GitLab, Bitbucket or your own server.',
        [yes, note('HTTPS, with a token'), part('GitHub only'), part('GitHub only')],
      ),
      feature(
        'Offline, with no sync conflicts',
        '/docs/help/sync/',
        'Write with no connection on any device. Edits to the same note merge when they sync, with no conflict copies.',
        [yes, yes, note('On My Computer, once open'), na],
      ),
      feature(
        'History and Trash',
        '/docs/history/',
        'Every version of a note and who made it: you, another device or an agent. Restore a version, revert one change, or bring a note back from Trash.',
        [yes, yes, yes, yes],
      ),
    ],
  },
  {
    id: 'agents',
    title: 'Agents',
    lede: 'Your AI agents work in your notes through a local MCP server, the <code>penmoss</code> CLI or your relay.',
    icon: 'sparkles',
    features: [
      feature(
        'Any MCP agent',
        '/docs/agents/',
        'Claude Code, Codex, OpenCode, any MCP client or the CLI searches, reads and edits your notes. An edit to a part you changed since it read it is refused.',
        [yes, na, na, yes],
      ),
      feature(
        'Comments your agent answers',
        '/docs/comments/',
        'Comment on any passage, and send a thread to an agent: its reply lands in the same thread.',
        [yes, yes, yes, part('Answers when asked')],
      ),
      feature(
        'Agent activity, one click to undo',
        '/docs/agents/activity/',
        'Everything an agent changed in a notebook, in one list, each with Undo.',
        [yes, yes, yes, part('Undoes note edits')],
      ),
      feature(
        'AI descriptions',
        '/docs/ai-descriptions/',
        'A sentence or two on what each note and tag is about, so you and your agents pick the right notes.',
        [yes, yes, part('Written by hand'), part('Reads and writes them')],
      ),
    ],
  },
  {
    id: 'editor',
    title: 'Writing',
    lede: 'A block editor with markdown underneath.',
    icon: 'pen',
    features: [
      feature(
        'A block editor that writes markdown',
        '/docs/editor/',
        'Type / for any block or write markdown: tables, checklists, callouts, toggles, code, Mermaid diagrams, math and line symbols.',
        [yes, yes, yes, yes],
      ),
      feature('Drawings', '/docs/editor/#drawings', 'Draw with Excalidraw inside a note.', [
        yes,
        yes,
        yes,
        no,
      ]),
      feature(
        'Pictures, files and embedded notes',
        '/docs/editor/#pictures-and-files',
        'Paste or drop pictures and files, or show another note inside this one.',
        [yes, yes, yes, yes],
      ),
      feature(
        'Markdown source and rich copy',
        '/docs/editor/#the-markdown-source',
        'Edit a note as its markdown source, and copy and paste with formatting kept.',
        [yes, yes, yes, na],
      ),
    ],
  },
  {
    id: 'organise',
    title: 'Organising',
    lede: 'Several notebooks, folders and tags, kept the way you like.',
    icon: 'folder',
    features: [
      feature(
        'Many notebooks and Quick Access',
        '/docs/organise/',
        'Each notebook is its own repository, all open side by side. Pin the notes you open most to the top.',
        [yes, yes, yes, yes],
      ),
      feature(
        'Tags you can rename, merge, delete and describe',
        '/docs/organise/#the-tags-page',
        'Rename a tag in every note at once, merge two, and say what each is for.',
        [yes, yes, yes, part('Reads descriptions')],
      ),
      feature(
        'Move, copy and duplicate',
        '/docs/organise/#notebooks',
        'Notes and folders, even between notebooks.',
        [yes, yes, yes, yes],
      ),
      feature(
        'Bases',
        '/docs/bases/',
        'Notes as a table, a board or cards of their properties: filtered, sorted, grouped and edited in place, in a .base file Obsidian opens too.',
        [yes, no, yes, no],
      ),
    ],
  },
  {
    id: 'find',
    title: 'Finding and connecting',
    lede: 'Get back to anything, and see how it fits together.',
    icon: 'search',
    features: [
      feature(
        'Search',
        '/docs/search/',
        'Phrases, prefixes, exclusions and titles, filtered by notebook, folder, tag or date.',
        [yes, yes, yes, yes],
      ),
      feature(
        'Search by meaning',
        '/docs/search/#semantic-search',
        'Find notes about something even when they use other words, with an on-device model.',
        [yes, no, no, no],
      ),
      feature(
        'Links, backlinks and the graph',
        '/docs/links/',
        'Link notes with [[, see what links here and what mentions it, and explore it all as a graph.',
        [yes, yes, yes, yes],
      ),
      feature(
        'Keyboard first',
        '/docs/shortcuts/',
        'Every action from the command palette, shortcuts you can rebind, and tabs.',
        [yes, note('With a keyboard'), note('Some keys stay the browser’s'), na],
      ),
    ],
  },
  {
    id: 'journal',
    title: 'Journal and capture',
    lede: 'A place for each day and week, and a fast way to get things down.',
    icon: 'calendar',
    features: [
      feature(
        'Daily and weekly notes',
        '/docs/journal/',
        'From your templates, in your notebook’s time zone, with a calendar to jump to any day or week.',
        [yes, yes, yes, yes],
      ),
      feature(
        'Quick capture',
        '/docs/quick-capture/',
        'A thought to today’s note, or a new note, from any app: a shortcut on the Mac; a tile, widget, Share or the icon’s shortcuts on Android.',
        [yes, yes, na, na],
      ),
    ],
  },
  {
    id: 'yours',
    title: 'Make it yours',
    lede: 'Look and feel, your way.',
    icon: 'palette',
    features: [
      feature(
        'Themes and fonts',
        '/docs/themes/',
        'Eight themes in light and dark, a theme editor for your own, and the fonts and sizes you read and write in.',
        [yes, yes, yes, na],
      ),
    ],
  },
  {
    id: 'open',
    title: 'Open and private',
    lede: 'Nothing to sign up for, nothing sent to us.',
    icon: 'lock',
    features: [
      feature(
        'Free and MIT Licensed',
        '/docs/help/faq/#is-penmoss-free',
        'The whole app is open source on GitHub.',
        [yes, yes, yes, na],
      ),
      feature(
        'Usage data only if you agree',
        '/docs/help/usage-data/',
        'Penmoss records what you use by name, never what you write, and shares it only if you say yes.',
        [yes, yes, note('Only when you choose My Computer'), na],
      ),
      feature(
        'Feedback to GitHub',
        '/docs/help/feedback/',
        'Send a bug or idea from the app as a GitHub issue.',
        [yes, yes, no, na],
      ),
    ],
  },
  {
    id: 'platforms',
    title: 'Platform-specific features',
    lede: 'What one app, or your relay, does for itself.',
    icon: 'devices',
    features: [
      feature(
        'Background sync',
        '/docs/install/android/#syncing-in-the-background',
        'Notes stay up to date without opening the app.',
        [no, yes, na, na],
      ),
      feature(
        'Your relay',
        '/docs/relay/',
        'Serves the whole app to any browser, and your notebooks to Claude on the web and your phone.',
        [na, na, yes, yes],
      ),
    ],
  },
];

/** Whether a feature works on a platform, fully or in part. */
function works(support: Support): boolean {
  return support !== 'no' && support !== 'n/a';
}

/**
 * The brochure's "where" line: empty when the feature works everywhere it applies, otherwise the
 * platforms it works on, as in "On the Mac and Android".
 */
export function whereLine(where: Record<Platform, Support>): string {
  const applies = PLATFORMS.filter(({ id }) => where[id] !== 'n/a');
  const on = applies.filter(({ id }) => works(where[id])).map(({ prose }) => prose);
  if (on.length === applies.length) return '';
  const list = on.length > 1 ? `${on.slice(0, -1).join(', ')} and ${on.at(-1)}` : (on[0] ?? '');
  return `On ${list}`;
}
