/**
 * Cross-platform wording check (ux-conventions, Every platform the same, PEN-411): every shared
 * phrase, label, and message below must appear verbatim in both the web app's sources (plus
 * `@penmoss/core/settings` & `ui-data`) and the Android app's Kotlin sources.
 *
 * `{}` stands for an interpolated value: `${…}` or `{…}` on the web, `${…}` or `$name` in Kotlin.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORDS = {
  // A note's properties (PEN-208, A1758): the Metadata section, a name's menu or sheet, a type change.
  Properties: [
    'Add Property…',
    'Remove Property',
    'Change Type',
    'Change “{}” to {}?',
    'Its value, “{}”, can’t be kept as {} and will be cleared.',
    'Remove “{}”?',
    'Its value, “{}”, goes with it.',
  ],
  // The Properties page and screen (PEN-377): every property, its type, notes, rename and delete.
  'All Properties': [
    'No properties in this notebook yet.',
    '{} is {} in every note.',
    'Renamed {} to {} in {}',
    '{} already had a different {}, and kept it.',
    'Deleted {} from {}.',
    'Delete {}?',
    'Removes {} and its value from {}, Trash included. The notes stay.',
    'Delete Property',
    'Notes with {}',
    '{} exists already: renaming merges the two.',
  ],
  // A plugin's base layout (PEN-376): turning it on, and its View Settings.
  'Base layouts': [
    'Turn on {} in Settings → Plugins to show this view.',
    'This layout has no settings.',
  ],
  'First run': [
    'Welcome to Penmoss',
    'Get Started',
    'Notes in a git repository you own. Three short steps and you’re writing.',
    'Create or Open Notebook',
    'Start a New Notebook',
    'Your first Penmoss notebook',
    'A new, empty notebook',
    'Open an Existing Notebook',
    'From a repository with Penmoss notes',
    'Pick Repository',
    'Create New Repo',
    'On GitHub, private',
    'Use Existing Repo',
    'An empty one you made',
    'Paste a URL',
    'Setting up the notebook…',
    'First sync failed: {}',
    'Open Anyway',
    'Open Now',
    'Couldn’t Finish Setting Up',
    'Listing this account’s repositories',
    'Refresh Repositories',
    'Add Another Account…',
    'Manage GitHub Accounts…',
    'Token (Account Not Named)',
    'Your first account; Send Feedback uses it',
    'Describe Notes for Agents?',
    'AI writes a short description into each note’s frontmatter, so agents see what a note holds before opening it.',
    'Turn On for All Notes',
    'It stays off. Settings → AI Descriptions turns it on later.',
    'Which AI Should Write Descriptions?',
    'Turn On and Start Writing',
    'Check Key',
    'Pick Branch',
    'Filter Branches',
    'The repository’s default branch',
    'Pick Folder',
    'Notebook Goes In',
    'New Folder…',
    'Pick where the new notebook goes.',
    'Filter Folders',
    'Clear Filter',
    'Collapse All',
    'Expand All',
    'Top of the repository',
    'No Notebooks Here',
    'Folders starting with a dot, and folders inside a notebook, aren’t listed.',
    'GitHub left some folders out of a large repository. Paste a URL with the folder for one not listed.',
    'New, made at the first sync',
    'Made at the first sync.',
    'Add Folder',
    'More Options',
    'Folder (Optional)',
    'Paste a URL Instead',
    'Signed In to GitHub',
    'Enter This Code on GitHub',
    'Waiting for you to approve…',
    'Sign-in cancelled.',
    'GitHub says the sign-in was not approved.',
    'The code ran out before it was approved. Sign in again for a new one.',
    'Add GitHub Account',
    'Sign In with GitHub',
    'Sign in as your other GitHub account. Your other accounts, and the notebooks added with them, stay as they are.',
    'On GitHub’s page, check the account shown at the top right is the one you want; switch accounts there if it isn’t.',
    'Checking GitHub',
    'Sign In Again',
    'GitHub Refused the Sign-In',
    'Repositories in an organisation with single sign-on need Penmoss authorised for it on GitHub.',
    'Penmoss lists your repositories and syncs with this sign-in.',
    'Can’t Reach GitHub',
    'GitHub Didn’t Answer',
    'Check the connection, then try again.',
    'If GitHub is limiting requests, wait a few minutes.',
    'Repository URL',
    'Name Your Notebook',
    'Make Notebook',
    'Notebook Name',
    'Change Owner',
    'GitHub didn’t say where a repository can be made. Go back and try again.',
    'Looking for notebooks…',
    'Already Added',
    'Showing the 300 most recently pushed. Paste a URL for others.',
    'Empty Repository',
    'A new notebook starts at its Root.',
    'This repository already holds a notebook.',
    'Start Another Notebook in a Folder',
    'Pick Notebook',
  ],
  History: [
    'Version History',
    'Saved by hand',
    'Moved to Trash',
    'Restored from Trash',
    'That did not work. Try again.',
    'Saved a version of the note as it is now.',
    'Restored the version of {} as a new change.',
    'The note already matches this version.',
    'Reverted this edit; later edits are kept.',
    'Nothing to revert: the note no longer has this edit.',
    'Copied the text of this version.',
    'Not saved as a version yet',
    'About Versions',
    'No versions yet.',
    'The first version',
    'Reading the changes…',
    'Before the edit:',
    'Restore This Version',
    'Revert This Edit',
    'Copy Text',
  ],
  'AI Descriptions': [
    'Every notebook describes its notes, unless a notebook, folder or note says Off.',
    'Nothing is described unless a notebook, folder or note says On.',
    'Describe a Note',
    'After a Pause',
    'At Sync',
    'After a Pause Of',
    '30 Seconds',
    '10 Minutes',
    'Describe All Notes',
    'Pick an AI provider below first.',
    'AI Provider',
    'Not Set Up',
    'Note Prompt',
    'Tag Prompt',
    'Test Key',
    'Saved. Anthropic accepted the key.',
    'Reset to Default',
    'No description yet. Write one, or let Claude.',
    'Written by AI Descriptions',
    'Keep Your Description?',
    'Claude would rewrite it the next time this note changes.',
    'Keep Mine',
    'Let Claude Update It',
    'AI Description',
    'Describing…',
    'Off: the description stays as it is',
    'Written by you: kept until you let Claude update it',
    'Waiting for the next change',
    'Everywhere',
    'Describe Now',
  ],
  Symbols: [
    'Removed {}. Your lists stay as they are.',
    '{} is already in the list.',
    'No symbols: add one, or restore the defaults.',
    'Add a Symbol or List Item',
    'Change Their Shortcuts',
    'Restore Defaults',
    'Line ⇄ bulleted item',
    'Line ⇄ numbered item',
  ],
  Dialogs: ['Close Send Feedback'],
  // On Launch and the Homepage (PEN-372): Settings → Note → Launch, and Set as Homepage.
  'On Launch': [
    'Last Session',
    'Today’s Note',
    'New Note',
    'On Launch',
    'Set as Homepage',
    'This is your Homepage now: Penmoss opens it at launch.',
    'This is your Homepage now. Settings → Note → On Launch can open it at launch.',
    'Last Session, Today’s Note, Homepage or New Note',
    'The note On Launch and Go to Homepage open',
  ],
  'Page Data': [
    'Page Data',
    'Page Data…',
    'Clear Saved Data?',
    'Clear Data…',
    'Clear Data',
    'Export JSON',
    'Export CSV',
    'This page hasn’t saved any data yet.',
    'Sent to Chat',
    'Pick a session above in Send To… to send your message.',
  ],
  'What’s New': ['Nothing that people using Penmoss would notice.', 'Earlier Versions'],
  'Relay & browser': ['Relay URL', 'Open in Browser'],
  'Bases bulk actions': [
    'Set Property…',
    'Set Property on {}',
    'Add Tag…',
    'Remove Tag…',
    'Move to Folder…',
    'Move to Trash',
  ],
  Tasks: [
    'Tasks',
    'Filter tasks',
    'Checklist items and checkbox symbols in your notes show up here.',
    'No tasks match “{}”.',
    'Every task here is complete.',
    'Completed tasks appear here once ticked.',
  ],
  'Settings search': [
    'Up to nine: a symbol, Checkbox, Bulleted or Numbered List Item',
    'Every notebook’s notes that want a description, now',
    'Holds your journal, Inbox and these settings',
    'The name and email commits are made with',
    'The licences of the open source software Penmoss includes',
    'Mark a line with a symbol at its start',
    'Your own copy of a theme, its colours and fonts',
    'AI writes a short description of each note, for agents',
    'After a pause, or at each sync',
    'What the AI is asked for each note, with tokens',
    'What the AI is asked to generate a tag’s description, with tokens',
    'The primary notebook’s changes go to the others',
    'What agents changed, in every notebook, with Undo',
    'Files an issue in htxryan/penmoss with your GitHub account',
  ],
  // Templates (PEN-363): the template picker, a plugin's questions and New's Note from Template….
  Templates: [
    'No Templates folder yet.',
    'Choose Templates Folder…',
    'No templates yet: add a note to the Templates folder.',
    'No template matches “{}”',
    'Fill in Template',
    'Note from Template…',
  ],
  // Note Composer and Open Random Note (PEN-373): Extract, Merge into Note and a random note.
  'Note Composer': [
    'Extract to New Note',
    'Leave Behind',
    'Merge “{}” into “{}”?',
    'Put It At',
    'End of Note',
    'Start of Note',
    'Merge into note…',
    'Open Random Note',
    'No other note to open.',
    'No note in this folder yet.',
  ],
  // The Tasks page's due dates (PEN-434): how it is sorted, a row's date, the due date menu, Undo.
  'Due Dates': [
    'Sort By',
    'By Note',
    'By Due Date',
    'Add Date to “{}”',
    'Due {}, “{}”',
    'Remove Date',
    '“{}” is due {}.',
    '“{}” has no due date.',
    'Untitled task',
  ],
};

/**
 * @param {string} dir
 * @param {readonly string[]} extensions
 * @returns {string[]}
 */
function filesIn(dir, extensions) {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => extensions.some((extension) => name.endsWith(extension)))
    .map((name) => join(dir, name));
}

/**
 * A source tree's text with its strings' line breaks and JSX spaces closed up.
 * @param {string} dir
 * @param {readonly string[]} extensions
 * @returns {string}
 */
function sourceText(dir, extensions) {
  return filesIn(dir, extensions)
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n')
    .replace(/\{' '\}/g, ' ')
    .replace(/"\s*\+\s*"/g, '')
    .replace(/\s+/g, ' ');
}

/** @param {string} text */
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A filled-in value, with one level of braces inside (`${shortWhen(at?.takeIf { it > 0 })}`). */
const BRACED = String.raw`\{(?:[^{}]|\{[^{}]*\})*\}`;
const WEB_VALUE = String.raw`(?:\$?${BRACED})`;
const KOTLIN_VALUE = String.raw`(?:\$${BRACED}|\$[A-Za-z_][\w.]*)`;

/**
 * The words as a pattern, `{}` standing for the side's interpolation.
 * @param {string} words
 * @param {string} value
 * @returns {RegExp}
 */
function wordPattern(words, value) {
  return new RegExp(words.split('{}').map(escapeRegex).join(value).replace(/ /g, '\\s+'));
}

/**
 * Checks every shared phrase against both `webText` and `androidText`.
 * @param {string} webText
 * @param {string} androidText
 * @param {Record<string, readonly string[]>} [groups]
 * @returns {string[]}
 */
export function findMissingWords(webText, androidText, groups = WORDS) {
  /** @type {string[]} */
  const missing = [];
  for (const [group, words] of Object.entries(groups)) {
    for (const each of words) {
      if (!wordPattern(each, WEB_VALUE).test(webText)) {
        missing.push(`${group} (web): ${each}`);
      }
      if (!wordPattern(each, KOTLIN_VALUE).test(androidText)) {
        missing.push(`${group} (Android): ${each}`);
      }
    }
  }
  return missing;
}

/**
 * Runs the cross-platform wording check against the repository rooted at `root`.
 * @param {string} root
 * @returns {string[]}
 */
export function checkAndroidWords(root) {
  const web = [
    sourceText(join(root, 'apps/web/src'), ['.ts', '.tsx']),
    sourceText(join(root, 'packages/core/src/settings'), ['.ts']),
    sourceText(join(root, 'packages/core/src/ui-data'), ['.ts']),
  ].join('\n');
  const android = sourceText(join(root, 'apps/android/app/src/main/java'), ['.kt']);
  return findMissingWords(web, android);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(import.meta.dirname, '..');
  const missing = checkAndroidWords(root);
  if (missing.length > 0) {
    console.error('android-words: shared Mac/Android phrases missing:');
    for (const item of missing) console.error(`  - ${item}`);
    process.exit(1);
  }
}
