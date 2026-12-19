/**
 * What Penmoss does, by capability: the brochure's Features page (src/pages/features.astro) shows
 * each capability's highlights beside a picture, and the docs home (src/components/docs/
 * FeaturesList.astro) lists every documented feature under the same capabilities. Each item links
 * to the docs page or heading that explains it.
 */
import type { IconName } from '../icons';

/** One highlight on the Features page. */
interface Highlight {
  readonly title: string;
  /** The docs page, or a heading on it, that explains it; none when no page does. */
  readonly href?: string;
  /** One plain sentence. */
  readonly body: string;
  /** Words in the body that link to where they're explained, each found once in it. */
  readonly links?: readonly { readonly text: string; readonly href: string }[];
}

/**
 * The picture beside a capability: the same feature on the Mac and on Android, from
 * site/public/img (light, as the brochure is): `<mac>-light.webp` (scripts/screenshots.mjs)
 * and `android-<android>-light.webp` (scripts/android-shots.mjs).
 */
interface Picture {
  readonly mac: string;
  readonly macAlt: string;
  readonly android: string;
  readonly androidAlt: string;
}

interface Capability {
  /** The section's anchor. */
  readonly id: string;
  readonly title: string;
  readonly lede: string;
  readonly icon: IconName;
  readonly picture: Picture;
  readonly highlights: readonly Highlight[];
}

export const CAPABILITIES: readonly Capability[] = [
  {
    id: 'write',
    title: 'Write',
    lede: 'A block editor that writes plain markdown.',
    icon: 'pen',
    picture: {
      mac: 'editor',
      macAlt:
        'A note in Penmoss for Mac with a callout and highlighted code, and the slash menu open on a new line',
      android: 'insert',
      androidAlt: 'The same note on Android, with Insert open on the kinds of block',
    },
    highlights: [
      {
        title: 'Block Editor',
        href: '/docs/editor/',
        body: 'Type / for any block, write markdown as you go, or edit the source.',
      },
      {
        title: 'Rich Text, Formulas, Diagrams, and Drawings',
        href: '/docs/editor/#blocks',
        body: 'Tables, checklists, callouts, code, Mermaid diagrams, math and Excalidraw drawings.',
        links: [
          { text: 'Mermaid', href: 'https://mermaid.js.org/intro/' },
          { text: 'Excalidraw', href: 'https://excalidraw.com/' },
        ],
      },
      {
        title: 'Pictures, Files and Embeds',
        href: '/docs/editor/#pictures-and-files',
        body: 'Drop in any file, or show another note inline.',
      },
    ],
  },
  {
    id: 'capture',
    title: 'Capture',
    lede: 'Get a thought down the moment you have it.',
    icon: 'download',
    picture: {
      mac: 'capture',
      macAlt: 'Quick Capture over today’s daily note on the Mac, with a thought and a link typed',
      android: 'capture',
      androidAlt: 'Capture to Penmoss on Android, with the same thought and link',
    },
    highlights: [
      {
        title: 'Quick Capture',
        href: '/docs/quick-capture/',
        body: 'Jot a thought from any app: a shortcut on the Mac; Share, a tile or a widget on Android; or the browser extension.',
      },
      {
        title: 'Web Clipping',
        href: '/docs/quick-capture/#a-web-page',
        body: 'Save a link’s page as text and pictures, or as a full screenshot.',
      },
      {
        title: 'Daily and Weekly Notes',
        href: '/docs/journal/',
        body: 'A note for each day and week from your templates, with a calendar to jump to any of them.',
      },
      {
        title: 'Version History',
        href: '/docs/history/',
        body: 'Every version and who made it; restore one, or revert a single change. Powered by plain git.',
      },
    ],
  },
  {
    id: 'organize',
    title: 'Organize',
    lede: 'Notebooks, folders, tags and views, kept your way.',
    icon: 'folder',
    picture: {
      mac: 'quick-access',
      macAlt:
        'Penmoss for Mac with two notes pinned in Quick Access, and the notebook’s folders in the sidebar',
      android: 'folder',
      androidAlt: 'The project’s folder on Android, its notes listed with their first lines',
    },
    highlights: [
      {
        title: 'Notebooks and Folders',
        href: '/docs/organise/',
        body: 'Separate repositories side by side, with folders sorted your way.',
      },
      {
        title: 'Tags and Properties',
        href: '/docs/organise/#tags',
        body: 'Tags and customizable typed fields on any note.',
      },
      {
        title: 'Bases',
        href: '/docs/bases/',
        body: 'Notes as a table, board or cards, filtered and edited in place.',
      },
      {
        title: 'Quick Access',
        href: '/docs/organise/#quick-access',
        body: 'Pin the notes you open most, on every device.',
      },
    ],
  },
  {
    id: 'find',
    title: 'Find',
    lede: 'Search, links, backlinks and a graph of your notes.',
    icon: 'search',
    picture: {
      mac: 'search',
      macAlt:
        'Search Notes on the Mac: three notes found for “offline”, with the folder, tag and time filters',
      android: 'search',
      androidAlt: 'The same search on Android, with its filters',
    },
    highlights: [
      {
        title: 'Search',
        href: '/docs/search/',
        body: 'Phrases and filters by notebook, folder, tag or date, or search by meaning on-device.',
      },
      {
        title: 'Links and the Graph',
        href: '/docs/links/',
        body: 'Link with [[, see what links back, and explore it all as a graph.',
      },
      {
        title: 'Command Palette and Tabs',
        href: '/docs/shortcuts/',
        body: 'Reach any action from the keyboard, and keep notes open in tabs.',
      },
    ],
  },
  {
    id: 'agents',
    title: 'Work with Agents',
    lede: 'The AI agents you already use, working right in your notes.',
    icon: 'sparkles',
    picture: {
      mac: 'history',
      macAlt:
        'A note’s History on the Mac, with Claude Code’s edit chosen and its added lines shown',
      android: 'history',
      androidAlt: 'The same edit by Claude Code in the note’s History on Android',
    },
    highlights: [
      {
        title: 'Bring Your Own Agent via MCP or CLI',
        href: '/docs/agents/connect/',
        body: 'Claude Code, Codex or any MCP agent on your Mac, Claude on the web and your phone, or the penmoss CLI.',
      },
      {
        title: 'Collaborate with Comments',
        href: '/docs/comments/#send-a-thread-to-an-agent',
        body: 'Send a thread to an agent; it edits the note and replies in the thread.',
      },
      {
        title: 'AI Descriptions',
        href: '/docs/ai-descriptions/',
        body: 'A sentence on each note and tag, so agents open the right ones.',
      },
      {
        title: 'Agent Activity',
        href: '/docs/agents/activity/',
        body: 'See every change an agent made, each with Undo.',
      },
    ],
  },
  {
    id: 'own',
    title: 'Own Your Notes',
    lede: 'Plain markdown files in a git repo you control.',
    icon: 'git',
    picture: {
      mac: 'first-version',
      macAlt:
        'A note’s first version in History on the Mac, as the plain markdown in your repository',
      android: 'first-version',
      androidAlt: 'The same first version on Android',
    },
    highlights: [
      {
        title: 'Plain Markdown in Git',
        href: '/docs/reference/notebook-format/',
        body: 'Every note is a file in your own repository, on any git host, with no Penmoss account.',
      },
      {
        title: 'Import from Obsidian',
        href: '/docs/organise/#obsidian-vaults',
        body: 'Import a vault; properties and bases stay in Obsidian’s format.',
      },
      {
        title: 'Free and Open Source',
        href: '/docs/help/faq/#is-penmoss-free',
        body: 'MIT licensed, the whole app on GitHub.',
      },
      {
        title: 'Self-Hosted Relay',
        href: '/docs/relay/',
        body: 'Run your own relay on your Cloudflare account to open your notes in any browser, and from Claude on the web.',
      },
    ],
  },
  {
    id: 'everywhere',
    title: 'Use Everywhere',
    lede: 'Mac, Android and any browser, online or off.',
    icon: 'devices',
    picture: {
      mac: 'hero',
      macAlt: 'The project note Driftwood 0.4 in Penmoss for Mac, with its table and diagram',
      android: 'note',
      androidAlt: 'The same note in Penmoss for Android',
    },
    highlights: [
      {
        title: 'Mac, Android and Browser',
        href: '/docs/more-devices/',
        body: 'The same app on your Mac, your phone, or any desktop or mobile browser.',
      },
      {
        title: 'Offline First',
        href: '/docs/help/sync/',
        body: 'Write with no connection; edits merge with no conflict copies, and Android syncs in the background.',
      },
      { title: 'Fast at Scale', body: 'Blazing fast even with 10,000+ notes.' },
    ],
  },
  {
    id: 'customize',
    title: 'Customize',
    lede: 'Themes, fonts, keyboard shortcuts and settings.',
    icon: 'palette',
    picture: {
      mac: 'appearance',
      macAlt: 'Settings, Appearance on the Mac, with its eight themes',
      android: 'appearance',
      androidAlt: 'Settings, Appearance on Android, with the same themes',
    },
    highlights: [
      {
        title: 'Themes',
        href: '/docs/themes/',
        body: 'Many color schemes (in both light and dark), or design your own.',
      },
      { title: 'Fonts and Sizes', href: '/docs/themes/', body: 'Pick what you read and write in.' },
      {
        title: 'Rebindable Keyboard Shortcuts',
        href: '/docs/shortcuts/',
        body: 'Robust, customizable keyboard shortcuts.',
      },
    ],
  },
];

/** One documented feature, by its docs page or heading, with the features that belong to it. */
interface DocFeature {
  readonly title: string;
  readonly href: string;
  readonly features?: readonly DocFeature[];
}

/**
 * Every feature the docs explain, under the capabilities above, in their order and by their names,
 * and then More, for what fits none of them: the docs home lists them, and so does the end of the
 * Features page.
 */
export const EVERY_FEATURE: readonly {
  readonly title: string;
  readonly features: readonly DocFeature[];
}[] = [
  {
    title: 'Write',
    features: [
      {
        title: 'Block Editor',
        href: '/docs/editor/',
        features: [
          { title: 'Markdown as You Type', href: '/docs/editor/#markdown-as-you-type' },
          { title: 'Callouts and Toggles', href: '/docs/editor/#blocks' },
          { title: 'Embedded Notes', href: '/docs/editor/#embedded-notes' },
          { title: 'Hidden Comments', href: '/docs/editor/#hidden-comments' },
          { title: 'Line Symbols', href: '/docs/editor/#line-symbols' },
          { title: 'Markdown Source', href: '/docs/editor/#the-markdown-source' },
          { title: 'Copy and Paste', href: '/docs/editor/#copy-and-paste' },
        ],
      },
      { title: 'Pictures and Files', href: '/docs/editor/#pictures-and-files' },
      { title: 'Drawings', href: '/docs/editor/#drawings' },
    ],
  },
  {
    title: 'Capture',
    features: [
      {
        title: 'Quick Capture',
        href: '/docs/quick-capture/',
        features: [{ title: 'Web Clipping', href: '/docs/quick-capture/#a-web-page' }],
      },
      {
        title: 'Daily and Weekly Notes',
        href: '/docs/journal/',
        features: [
          { title: 'Calendar', href: '/docs/journal/#the-calendar' },
          { title: 'Journal Templates', href: '/docs/journal/#templates' },
        ],
      },
      {
        title: 'Templates',
        href: '/docs/templates/',
        features: [{ title: 'Templater', href: '/docs/templates/#templater' }],
      },
      { title: 'Version History', href: '/docs/history/#version-history' },
    ],
  },
  {
    title: 'Organize',
    features: [
      { title: 'Notebooks', href: '/docs/organise/#notebooks' },
      { title: 'Folders', href: '/docs/organise/#folders' },
      { title: 'Tags', href: '/docs/organise/#tags' },
      { title: 'Properties', href: '/docs/organise/#properties' },
      { title: 'Quick Access', href: '/docs/organise/#quick-access' },
      {
        title: 'Bases',
        href: '/docs/bases/',
        features: [
          { title: 'Boards', href: '/docs/bases/#boards' },
          { title: 'Formulas', href: '/docs/bases/#formulas' },
        ],
      },
      { title: 'Pages and Plugins', href: '/docs/plugins/' },
    ],
  },
  {
    title: 'Find',
    features: [
      { title: 'Search', href: '/docs/search/' },
      {
        title: 'Links',
        href: '/docs/links/#link-to-a-note',
        features: [
          { title: 'Backlinks and Outgoing Links', href: '/docs/links/#backlinks' },
          { title: 'Graph Linked Notes', href: '/docs/links/#the-graph' },
        ],
      },
      { title: 'Command Palette', href: '/docs/shortcuts/' },
      { title: 'Tabs', href: '/docs/shortcuts/#tabs' },
      { title: 'Split Panes and Workspaces', href: '/docs/shortcuts/#split-panes' },
    ],
  },
  {
    title: 'Work with Agents',
    features: [
      { title: 'How Agents Work', href: '/docs/agents/' },
      {
        title: 'Connect an Agent',
        href: '/docs/agents/connect/',
        features: [
          { title: 'Use Penmoss in Claude', href: '/docs/agents/claude-ai/' },
          { title: 'CLI', href: '/docs/reference/cli/' },
          { title: 'MCP', href: '/docs/reference/mcp/' },
        ],
      },
      { title: 'Copy Agent Reference', href: '/docs/agents/#point-an-agent-at-a-note' },
      { title: 'Safe Edits', href: '/docs/agents/#safe-edits' },
      {
        title: 'Comments',
        href: '/docs/comments/',
        features: [
          { title: 'Send Comments to an Agent', href: '/docs/comments/#send-a-thread-to-an-agent' },
          {
            title: 'Comments in Claude Code',
            href: '/docs/agents/connect/#receive-comments-from-your-notes',
          },
        ],
      },
      { title: 'AI Descriptions', href: '/docs/ai-descriptions/' },
      { title: 'Agent Activity', href: '/docs/agents/activity/' },
    ],
  },
  {
    title: 'Own Your Notes',
    features: [
      { title: 'Repository Structure', href: '/docs/reference/notebook-format/' },
      {
        title: 'Git Sign-In and Tokens',
        href: '/docs/git/',
        features: [
          { title: 'Several GitHub Accounts', href: '/docs/git/#several-github-accounts' },
        ],
      },
      { title: 'Obsidian Import', href: '/docs/organise/#obsidian-vaults' },
      { title: 'Self-Hosted Relay', href: '/docs/relay/' },
      {
        title: 'Privacy and Security',
        href: '/docs/help/privacy/',
        features: [{ title: 'Usage Data', href: '/docs/help/usage-data/' }],
      },
      { title: 'Free and Open Source', href: '/docs/help/faq/#is-penmoss-free' },
    ],
  },
  {
    title: 'Use Everywhere',
    features: [
      { title: 'Mac App', href: '/docs/install/mac/' },
      { title: 'Android App', href: '/docs/install/android/' },
      { title: 'Browser App', href: '/docs/browser/' },
      { title: 'Browser Extension', href: '/docs/extension/' },
      { title: 'Sync, Offline and Merging', href: '/docs/help/sync/' },
      { title: 'Manage Your Relay', href: '/docs/relay/manage/' },
    ],
  },
  {
    title: 'Customize',
    features: [
      { title: 'Themes and Fonts', href: '/docs/themes/' },
      { title: 'Keyboard Shortcuts', href: '/docs/shortcuts/#default-shortcuts' },
      { title: 'Settings', href: '/docs/reference/settings/' },
    ],
  },
  {
    title: 'More',
    features: [
      { title: 'Trash', href: '/docs/history/#trash' },
      {
        title: 'Updates and the Alpha Channel',
        href: '/docs/help/updates/',
        features: [{ title: 'Release Notes', href: '/docs/releases/' }],
      },
      { title: 'Send Feedback', href: '/docs/help/feedback/' },
    ],
  },
];
