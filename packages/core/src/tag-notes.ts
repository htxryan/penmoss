/**
 * Shared Add Tag… and Remove Tag… wording and change counts across Mac and Android
 * (PEN-311 item 1, PEN-409, A1985). Zero imports so Node 24 loads `@penmoss/core/tag-notes`
 * directly in ESLint rules (`confirm-title-case.js`).
 */

const counted = (count: number, word: string): string =>
  `${count} ${count === 1 ? word : `${word}s`}`;

export const TAG_INVALID_MESSAGE =
  'A tag is letters, digits, - and _, with / for levels, and no spaces.';

export const TAG_NOTES_COPY = {
  addAction: 'Add Tag',
  removeAction: 'Remove Tag',
  addPlaceholder: 'Find a tag, or type a new one',
  removePlaceholder: 'Find a tag',
  newTag: 'New Tag',
  titleAdd: 'Add a Tag to {what}',
  titleRemove: 'Remove a Tag from {what}',
  subjectFolder: 'the {notes} in “{name}”',
  leadAdd: 'Pick a tag for {subject}, or type a new one.',
  leadRemove: 'Pick the tag to remove from {subject}.',
  leadEmptyOne: 'It has no tags.',
  leadEmptyMany: 'They have no tags.',
  previewAlreadyOne: 'It has #{tag} already.',
  previewAlreadyMany: 'They all have #{tag} already.',
  previewNoneHas: 'None of them has #{tag}.',
  previewWillAdd: '#{tag} will be added to {notes}.',
  previewWillRemove: '#{tag} will be removed from {notes}, where it is written too.',
  saidAdded: 'Added #{tag} to {notes}.',
  saidRemoved: 'Removed #{tag} from {notes}.',
  failedAdd: 'Could not add #{tag} to {notes}.',
  failedRemove: 'Could not remove #{tag} from {notes}.',
  partialAdd: 'Added #{tag} to {changed} of {asked} notes; {failed} failed.',
  partialRemove: 'Removed #{tag} from {changed} of {asked} notes; {failed} failed.',
} as const;

export interface TagNotesTargetInfo {
  readonly mode: 'add' | 'remove';
  readonly count: number;
  /** The note's title, or the folder's name; null for several selected notes. */
  readonly name: string | null;
  readonly folder: boolean;
}

export function tagNotesTitle(target: TagNotesTargetInfo): string {
  const what =
    target.name !== null && !target.folder ? `“${target.name}”` : counted(target.count, 'Note');
  const template = target.mode === 'add' ? TAG_NOTES_COPY.titleAdd : TAG_NOTES_COPY.titleRemove;
  return template.replace('{what}', what);
}

function tagNotesSubject(target: TagNotesTargetInfo): string {
  if (target.folder) {
    return TAG_NOTES_COPY.subjectFolder
      .replace('{notes}', counted(target.count, 'note'))
      .replace('{name}', target.name ?? '');
  }
  if (target.name !== null) return `“${target.name}”`;
  return counted(target.count, 'note');
}

export function tagNotesLead(target: TagNotesTargetInfo, hasCarriedTags: boolean): string {
  if (target.mode === 'add') {
    return TAG_NOTES_COPY.leadAdd.replace('{subject}', tagNotesSubject(target));
  }
  if (!hasCarriedTags) {
    return target.name !== null && !target.folder
      ? TAG_NOTES_COPY.leadEmptyOne
      : TAG_NOTES_COPY.leadEmptyMany;
  }
  return TAG_NOTES_COPY.leadRemove.replace('{subject}', tagNotesSubject(target));
}

export function tagNotesChanges(
  mode: 'add' | 'remove',
  total: number,
  carriedCount: number,
): number {
  return mode === 'add' ? total - carriedCount : carriedCount;
}

export function tagNotesPreview(
  mode: 'add' | 'remove',
  tag: string,
  total: number,
  carriedCount: number,
): string {
  const changes = tagNotesChanges(mode, total, carriedCount);
  if (changes === 0) {
    if (mode === 'add') {
      const template =
        total === 1 ? TAG_NOTES_COPY.previewAlreadyOne : TAG_NOTES_COPY.previewAlreadyMany;
      return template.replace('{tag}', tag);
    }
    return TAG_NOTES_COPY.previewNoneHas.replace('{tag}', tag);
  }
  const template =
    mode === 'add' ? TAG_NOTES_COPY.previewWillAdd : TAG_NOTES_COPY.previewWillRemove;
  return template.replace('{tag}', tag).replace('{notes}', counted(changes, 'note'));
}

export function tagNotesSaid(mode: 'add' | 'remove', tag: string, count: number): string {
  const template = mode === 'add' ? TAG_NOTES_COPY.saidAdded : TAG_NOTES_COPY.saidRemoved;
  return template.replace('{tag}', tag).replace('{notes}', counted(count, 'note'));
}

export function tagNotesOutcomeText(
  mode: 'add' | 'remove',
  tag: string,
  asked: number,
  changed: number,
  failed: number,
): string {
  if (failed === 0) return tagNotesSaid(mode, tag, changed);
  if (changed === 0) {
    const template = mode === 'add' ? TAG_NOTES_COPY.failedAdd : TAG_NOTES_COPY.failedRemove;
    return template.replace('{tag}', tag).replace('{notes}', counted(asked, 'note'));
  }
  const template = mode === 'add' ? TAG_NOTES_COPY.partialAdd : TAG_NOTES_COPY.partialRemove;
  return template
    .replace('{tag}', tag)
    .replace('{changed}', String(changed))
    .replace('{asked}', String(asked))
    .replace('{failed}', String(failed));
}
