/**
 * Refusal advice for the notes boundary (T25, A830; extracted in T3 of PEN-401): maps each
 * `LocalError` code to actionable advice so MCP agents (and the CLI, which shares this table)
 * know what went wrong and what to do next.
 */
import { MAX_ATTACHMENT_BYTES } from '@penmoss/core/attachments';
import { capitalise, formatBytes } from '@penmoss/core/words';
import { MAX_MARKDOWN_BYTES } from '../note-writes';

export const BASE_HINT =
  'Call read_note first and pass the baseVersion it returns (or the baseVersion your previous edit of this note returned).';

const NO_VERSION = 'Call get_history without versionId to list the note’s versions.';

/** The refusal codes, as advice for an agent in a git notebook's terms. */
const ADVICE: Readonly<Record<string, string>> = {
  not_found:
    'No note with this id in this git notebook. Find ids with search_notes, list_recent or list_folder.',
  base_required: BASE_HINT,
  base_unknown:
    'That baseVersion is too old or unknown. Call read_note again, check the text, and retry with the new baseVersion.',
  in_trash:
    'The note is in Trash. Restore it with restore_note first; it cannot be changed until then.',
  folder_not_found: 'Find folder ids with list_folder.',
  unknown_properties:
    'Those are Penmoss’s own fields. Set title, tags and description by name, and anything else as a custom property.',
  invalid_property: 'Fix the property’s name or value as the message says, then retry.',
  text_not_found: 'Call read_note to see the exact text; find must match it exactly.',
  text_ambiguous:
    'Make find longer so it occurs once, or set all: true to replace every occurrence.',
  too_large: `Send at most ${formatBytes(MAX_MARKDOWN_BYTES)} of markdown per call; split a long edit into several appends.`,
  offset_past_end: 'Pass the nextOffset a previous read_note returned, or leave offset out.',
  folder_changed:
    'Someone renamed the folder since you saw it: call list_folder again, then retry with its current name as expectedName.',
  folder_moved:
    'Someone moved the folder since you saw it: call list_folder again, then retry with its current parent as expectedParentId.',
  folder_cycle: 'Choose a parent outside the folder you are moving.',
  setting_changed: 'Call get_settings again, then retry with the values it gives as base.',
  invalid_setting:
    'Call get_settings to see this notebook’s settings: timeZone, template.daily and template.weekly. An icon is lucide:<name> or one character.',
  version_not_found: NO_VERSION,
  not_in_note:
    'Pass a path the note links to, exactly as read_note shows it (attachments/<hash>.<ext>).',
  attachment_missing:
    'The note links to it, but this copy of the notebook does not have it yet: the app that added it may not have pushed it. Try again shortly, or ask the user to keep the note open there until it syncs.',
  file_too_large: `Send a file of at most ${formatBytes(MAX_ATTACHMENT_BYTES)}: larger files do not go into a git notebook.`,
  tag_exists:
    'Check with list_tags that merging the two tags is what the user wants, then call rename_tag again with merge: true.',
  setting_not_allowed:
    "A git notebook keeps only its time zone, its daily and weekly templates, its Templates folder, its badge, its AI Descriptions value, the icons on its notes, folders and tags, its graph's view and its plugins' settings (timeZone, template.daily, template.weekly, template.folder, badge.*, ai.description, icon.note.<id>, icon.folder.<id>, icon.tag.<name>, graph.view, plugin.<plugin id> as JSON text).",
  // The base tools' (PEN-272).
  is_base: 'That is a base: read it with read_base or query_base, change it with update_base.',
  is_item: "That is a plugin's item, such as a page: read and change it with its own tools.",
  // A plugin kind's tools' (PEN-296 T5).
  wrong_kind: 'Find the item with search_notes or list_folder, and use the tools of its kind.',
  file_not_found: 'Read the item with its read_ tool to see its files and their paths.',
  file_exists: 'Pick another path, or delete that file first.',
  bad_path:
    'Use a relative path such as index.html or js/app.js, with no part starting with a dot.',
  too_many_files: 'Remove files the item no longer needs first.',
  too_much_text: 'Keep the item’s text files smaller: put large data in fewer, smaller files.',
  kind_not_here: 'The plugin is not on in that notebook: make it in a notebook where it is.',
  not_a_base: 'Find bases with list_bases.',
  view_not_found: 'Call read_base to see the base’s views by name.',
  invalid_change: 'Fix the change as the message says (read_base shows the base), then retry.',
  last_view: 'Add another view first, or change this one.',
  invalid_base:
    'Fix the YAML as the message says: a .base file as read_base gives it, with at least one view and every view’s name different.',
  no_views: 'Add a view with update_base (an addView change).',
  // The comment tools' (A775, A1064).
  thread_not_found:
    'Call list_comment_threads with the note id (status "all" includes resolved threads).',
  comment_not_found: 'Call read_comment_thread to see the thread’s comments and their ids.',
  quote_not_found:
    'Call read_note and copy a short passage exactly as written (one sentence works best).',
  occurrence_not_found: 'Pass an occurrence from 1 up to the number of times the text occurs.',
  too_many_threads: 'Reply in an existing thread instead.',
  too_many_comments: 'Start a new thread instead.',
  agent_not_allowed: 'The user does this in the app.',
  not_your_comment: 'Reply in the thread instead.',
  // Only without meaning (A1156): hybrid is then words alone.
  semantic_unavailable: 'Search with mode "full-text" (or "hybrid", which is the same here).',
  ambiguous_key:
    'More than one live note shares this key: call list_key_conflicts to see them, pass a note’s 26-character id or short id, or reassign one with set_note_key.',
  no_key_counter:
    'Neither this note’s folder nor any ancestor has a key counter: configure one with set_folder_keys first, or pass an explicit key.',
  invalid_key:
    'A note key is PREFIX-NUMBER, where PREFIX is 1–12 uppercase letters or digits starting with a letter and NUMBER is a positive integer (e.g. PEN-342).',
  invalid_prefix:
    'A key prefix is 1–12 uppercase letters or digits starting with a letter (e.g. PEN, ADR, DOC).',
};

/** CLI overrides for refusal codes whose MCP advice names MCP tools. */
const CLI_ADVICE: Readonly<Record<string, string>> = {
  not_found:
    'No note with this id in this git notebook. Find notes with penmoss search or penmoss ls --recent.',
  base_required: 'Read the note first with penmoss cat <note> --json and pass --base <version>.',
  base_unknown:
    'That base version is too old or unknown. Read the note again with penmoss cat and retry.',
  in_trash:
    'The note is in Trash. Restore it with penmoss restore first; it cannot be changed until then.',
  folder_not_found: 'Find folders with penmoss folder ls or penmoss ls.',
  text_not_found: 'Run penmoss cat --body to see the exact text.',
  text_ambiguous:
    'Make --replace longer so it occurs once, or add --all to replace every occurrence.',
  folder_changed:
    'Someone renamed the folder since you saw it: list folders with penmoss folder ls and retry.',
  folder_moved:
    'Someone moved the folder since you saw it: list folders with penmoss folder ls and retry.',
  setting_changed: 'Run penmoss settings again, then retry.',
  invalid_setting:
    'Run penmoss settings to see this notebook’s settings: timeZone, template.daily and template.weekly. An icon is lucide:<name> or one character.',
  version_not_found: 'Run penmoss history <note> to list the note’s versions.',
  not_in_note:
    'Pass a path the note links to, exactly as penmoss cat shows it (attachments/<hash>.<ext>).',
  tag_exists: 'Pass --merge to penmoss tag rename to merge into the existing tag.',
  is_base:
    'That is a base: read it with penmoss base show or penmoss base query, change it with penmoss base set.',
  is_item: 'That is a plugin item, such as a page: use penmoss page commands to read or change it.',
  wrong_kind: 'Find the item with penmoss search or penmoss ls.',
  file_not_found: 'List the item’s files with penmoss page show <page>.',
  not_a_base: 'Find bases with penmoss base ls.',
  view_not_found: 'Run penmoss base show <base> to see the base’s views by name.',
  invalid_change:
    'Fix the change as the message says (penmoss base show shows the base), then retry.',
  invalid_base:
    'Fix the YAML as the message says: a .base file as penmoss base show gives it, with at least one view and every view’s name different.',
  no_views: 'Add a view with penmoss base set --change \'{"op":"addView",…}\'.',
  semantic_unavailable: 'Search with --mode full-text (or --mode hybrid, which is the same here).',
  ambiguous_key:
    'More than one live note shares this key: run penmoss keys conflicts to see them, pass a note’s id or short id, or reassign one with penmoss keys note.',
  no_key_counter:
    'Neither this note’s folder nor any ancestor has a key counter: configure one with penmoss keys set first, or pass an explicit key.',
};

/** The advice for one refusal code, when there is some. */
export function adviceFor(code: string, surface: 'mcp' | 'cli' = 'mcp'): string | undefined {
  if (surface === 'cli' && Object.hasOwn(CLI_ADVICE, code)) return CLI_ADVICE[code];
  return Object.hasOwn(ADVICE, code) ? ADVICE[code] : undefined;
}

/**
 * Actionable hints for a refusal (`LocalError`), shared by MCP (`describeRefusal`) and the CLI
 * (`apiErrorOf`) so both surfaces explain every refusal code consistently.
 */
export function refusalHints(
  error: {
    readonly code?: string | undefined;
    readonly details?: Record<string, unknown> | undefined;
  },
  surface: 'mcp' | 'cli' = 'mcp',
): string[] {
  const code = error.code ?? 'error';
  const details = error.details ?? {};
  if (code === 'conflict') {
    if (surface === 'cli') return [];
    const lines = [conflictAdvice(details)];
    if (typeof details['current'] === 'string') {
      lines.push(
        `Current text of ${typeof details['target'] === 'string' ? details['target'] : 'the target'}:\n${details['current']}`,
      );
    }
    return lines;
  }
  if (code === 'heading_not_found' || code === 'heading_ambiguous') {
    const headings = Array.isArray(details['headings']) ? (details['headings'] as string[]) : [];
    return [
      headings.length > 0
        ? surface === 'cli'
          ? `The note’s headings: ${headings.join(' | ')}. Name one exactly; "## Plans" picks a level.`
          : `The note's headings: ${headings.join(' | ')}. Name one exactly (e.g. "## Plans" to pick a level).`
        : surface === 'cli'
          ? 'The note has no headings: append without --heading.'
          : 'The note has no headings: use append_to_note without a heading.',
    ];
  }
  const advice = adviceFor(code, surface);
  return advice ? [advice] : [];
}

/**
 * What to do about a 409 conflict, naming who changed the part when the note
 * knows (A176): another device or agent, the agent's own later edit, or
 * neither ("This part changed…"). Never "someone else" for the agent's own edit.
 */
function conflictAdvice(details: Record<string, unknown>): string {
  const others = Array.isArray(details['changedBy'])
    ? (details['changedBy'] as unknown[]).filter((each): each is string => typeof each === 'string')
    : [];
  const you = details['changedByYou'] === true;
  const redo =
    'call read_note again, then redo your edit on the current text with the new baseVersion.';
  if (others.length > 0) {
    const names =
      others.length === 1 ? others[0]! : `${others.slice(0, -1).join(', ')} and ${others.at(-1)!}`;
    return (
      `${names}${you ? ' (and your own later edit)' : ''} changed this part of the note after your baseVersion. ` +
      `Do not overwrite that change blindly: ${redo}`
    );
  }
  if (you) {
    return (
      'Your own later edit changed this part of the note after this baseVersion: you passed an older one. ' +
      `Use the baseVersion your last edit returned, or ${redo}`
    );
  }
  return `This part changed after your baseVersion. ${capitalise(redo)}`;
}

/**
 * A refusal (a `LocalError`'s `{ code, message, details }`) as tool error text: what went wrong
 * and what to do next, so an agent can correct itself.
 */
export function describeRefusal(error: {
  readonly code?: string;
  readonly message?: string;
  readonly details?: Record<string, unknown>;
}): string {
  const code = error.code ?? 'error';
  const lines = [
    `${error.message ?? 'The request failed'} (${code}).`,
    ...refusalHints(error, 'mcp'),
  ];
  return lines.join('\n');
}
