/**
 * Release notes' one schema (PEN-104, PEN-108, PEN-227): the kinds and platforms of a pull
 * request's Release note, the words each is shown with, and `release-notes.json`, which the
 * release jobs write (`.github/scripts/release-notes.mjs`) and the Mac app, the web page, the docs'
 * Release notes page and Android read. Plain, erasable TypeScript with no imports, so the CI
 * scripts load it with Node's type stripping, as they do `line-symbols.ts`; Android gets it as
 * generated Kotlin (A1736).
 */

/** The kinds of note, in the order release notes list them. */
export const NOTE_KINDS = ['new', 'improved', 'fixed'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** Each kind as people read it. */
export const NOTE_KIND_LABELS: Readonly<Record<NoteKind, string>> = {
  new: 'New',
  improved: 'Improved',
  fixed: 'Fixed',
};

/** The platforms a note can be about alone; a note about all has none. */
export const NOTE_PLATFORMS = ['mac', 'android', 'extension'] as const;
export type NotePlatform = (typeof NOTE_PLATFORMS)[number];

/** Each platform as people read it. */
export const NOTE_PLATFORM_LABELS: Readonly<Record<NotePlatform, string>> = {
  mac: 'Mac',
  android: 'Android',
  extension: 'Extension',
};

/** The file beside each release, and the schema this code writes and reads whole. */
export const NOTES_FILE = 'release-notes.json';
export const NOTES_SCHEMA = 1;

/** One release note. */
export interface ReleaseNote {
  /** The build that merged it. */
  readonly build: number;
  readonly pr: number;
  readonly kind: NoteKind;
  /** Only on one platform; null for both. */
  readonly platform: NotePlatform | null;
  readonly text: string;
}

/** A published stable release, as the notes place it. */
export interface ReleaseNotesRelease {
  readonly version: string;
  readonly tag: string;
  readonly build: number;
  readonly date: string;
}

/** `release-notes.json` as the apps read it. */
export interface ReleaseNotesFile {
  /** 1; a newer schema comes with no notes, and the reader links to GitHub. */
  readonly schema: number;
  readonly generated: string;
  readonly notes: readonly ReleaseNote[];
  readonly releases: readonly ReleaseNotesRelease[];
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** A note as stored, or null when it isn't one. */
export function parseReleaseNoteEntry(value: unknown): ReleaseNote | null {
  const v = value as Partial<Record<keyof ReleaseNote, unknown>> | null;
  if (!v || typeof v !== 'object') return null;
  if (!isCount(v.build) || !isCount(v.pr)) return null;
  if (!(NOTE_KINDS as readonly unknown[]).includes(v.kind)) return null;
  const platform = v.platform ?? null;
  if (platform !== null && !(NOTE_PLATFORMS as readonly unknown[]).includes(platform)) return null;
  if (typeof v.text !== 'string') return null;
  return {
    build: v.build,
    pr: v.pr,
    kind: v.kind as NoteKind,
    platform: platform as NotePlatform | null,
    text: v.text,
  };
}

function parseRelease(value: unknown): ReleaseNotesRelease | null {
  const v = value as Partial<Record<keyof ReleaseNotesRelease, unknown>> | null;
  if (!v || typeof v !== 'object') return null;
  if (typeof v.version !== 'string' || typeof v.tag !== 'string' || !isCount(v.build)) return null;
  return {
    version: v.version,
    tag: v.tag,
    build: v.build,
    date: typeof v.date === 'string' ? v.date : '',
  };
}

/**
 * A notes file as the apps may read it, or null when it isn't one. A newer schema is kept as just
 * its number, so the reader says to read the notes on GitHub; schema 1 must be whole.
 */
export function parseReleaseNotesFile(text: string): ReleaseNotesFile | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const v = value as { schema?: unknown; generated?: unknown; notes?: unknown; releases?: unknown };
  if (!v || typeof v !== 'object' || !isCount(v.schema) || v.schema < 1) return null;
  if (v.schema > NOTES_SCHEMA) return { schema: v.schema, generated: '', notes: [], releases: [] };
  if (!Array.isArray(v.notes) || !Array.isArray(v.releases)) return null;
  const notes = v.notes.map(parseReleaseNoteEntry);
  const releases = v.releases.map(parseRelease);
  if (notes.includes(null) || releases.includes(null)) return null;
  return {
    schema: NOTES_SCHEMA,
    generated: typeof v.generated === 'string' ? v.generated : '',
    notes: notes as ReleaseNote[],
    releases: releases as ReleaseNotesRelease[],
  };
}
