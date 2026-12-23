/**
 * The notes a base can show, as its expressions see them (PEN-268): each client's records made
 * into `BaseFile`s, links resolved to paths and backlinks worked out, once per query.
 */
import type { NoteLink } from '../links';
import type { PropertyType, PropertyValue } from '../properties';
import type { BaseFile } from './expr';

/** What every client knows of a note from its records, without opening it. */
export interface BaseNote {
  readonly id: string;
  readonly title: string;
  /** Sequential note key (e.g. `PEN-342`), exposed as `file.key`. */
  readonly key?: string | null | undefined;
  /** `note`, `daily`, `base` …: bases are left out. */
  readonly kind?: string;
  /** Its folder's names from the top, joined with `/`; `''` at the top level. */
  readonly folderPath: string;
  /**
   * Its rendered file's path in the notebook, when it has been rendered (`storedNotePath`): only
   * its file name counts. Its folder is `folderPath`, as Penmoss shows it, even where the folder's
   * directory on disk carries an id suffix (#346).
   */
  readonly path?: string | null | undefined;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Its size in bytes, as near as the client knows it. */
  readonly size: number;
  readonly tags: readonly string[];
  readonly links?: readonly NoteLink[] | undefined;
  readonly properties?: Readonly<Record<string, PropertyValue>> | undefined;
  readonly propertyTypes?: Readonly<Record<string, PropertyType>> | undefined;
  /** Its first picture's `src`, for Cards (PEN-270). */
  readonly picture?: string | undefined;
}

/** Characters a file name can't hold on the platforms notebooks sync to. */
const UNSAFE = /[\\/:*?"<>|#^[\]]/g;

/** A title as a file name, before the renderer has given the note one. */
function fileNameOf(title: string): string {
  const name = title.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  return name === '' ? 'Untitled' : name.slice(0, 200);
}

/** Its path as Penmoss shows it: its folder's path and its file's name (#346). */
function pathOf(note: BaseNote): string {
  const name = note.path
    ? note.path.slice(note.path.lastIndexOf('/') + 1)
    : `${fileNameOf(note.title)}.md`;
  return note.folderPath ? `${note.folderPath}/${name}` : name;
}

const DAY = 86_400_000;

/**
 * When a note was made, for `file.ctime`. A daily or weekly note's `created` is a day with no time,
 * kept as midnight UTC; a base's dates are read in this device's zone, where that is the evening
 * before in the Americas, so it is that day's midnight here instead.
 */
function ctimeOf(note: BaseNote): number {
  const day = (note.kind === 'daily' || note.kind === 'weekly') && note.createdAt % DAY === 0;
  if (!day) return note.createdAt;
  const at = new Date(note.createdAt);
  return new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()).getTime();
}

/** The notes as files: bases left out, each link to a note as that note's path. */
export function baseFilesOf(notes: Iterable<BaseNote>): BaseFile[] {
  const live = [...notes].filter((note) => note.kind !== 'base');
  const paths = new Map(live.map((note) => [note.id, pathOf(note)] as const));
  const backlinks = new Map<string, Set<string>>();
  for (const note of live) {
    for (const link of note.links ?? []) {
      if (link.embed || link.noteId === null || link.noteId === note.id) continue;
      let from = backlinks.get(link.noteId);
      if (!from) backlinks.set(link.noteId, (from = new Set()));
      from.add(paths.get(note.id)!);
    }
  }
  return live.map((note) => {
    const path = paths.get(note.id)!;
    const slash = path.lastIndexOf('/');
    const name = path.slice(slash + 1);
    const dot = name.lastIndexOf('.');
    const target = (link: NoteLink) => (link.noteId && paths.get(link.noteId)) || link.target;
    const from = backlinks.get(note.id);
    const links: string[] = [];
    const embeds: string[] = [];
    for (const link of note.links ?? []) (link.embed ? embeds : links).push(target(link));
    return {
      id: note.id,
      ...(note.key ? { key: note.key } : {}),
      name,
      path,
      folder: slash === -1 ? '' : path.slice(0, slash),
      ext: dot > 0 ? name.slice(dot + 1) : '',
      size: note.size,
      ctime: ctimeOf(note),
      mtime: note.updatedAt,
      tags: note.tags.some((tag) => tag.startsWith('#'))
        ? note.tags.map((tag) => tag.replace(/^#/, ''))
        : note.tags,
      links: links.length > 1 ? [...new Set(links)] : links,
      embeds,
      backlinks: from ? [...from] : [],
      properties: note.properties ?? {},
      ...(note.propertyTypes ? { propertyTypes: note.propertyTypes } : {}),
      ...(note.picture ? { picture: note.picture } : {}),
    };
  });
}
