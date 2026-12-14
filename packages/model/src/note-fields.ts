/**
 * The frontmatter fields a device writes for a note (T11, T15): what the
 * source view shows above the body, and what Copy as Markdown puts above a
 * whole note, so a copy matches the source. Shared by the web app and the
 * Android editor page (T40 P8), so the two cannot drift.
 */
import { readIdentity, readTitle } from './note';
import { frontmatterTags } from './tags';
import { readAiSetting, readDescription } from './description';
import { readProperties } from './properties';
import type { Yjs14Replica } from './yjs14';
import type * as Core from '@penmoss/core';
import type { createFrontmatter, LinkResolver } from '@penmoss/core';
import { AI_DESCRIPTION_FRONTMATTER } from '@penmoss/core/ai-description';

/** Fields for a whole note's frontmatter (Copy as Markdown with nothing selected). */
export type NoteFields = Parameters<typeof createFrontmatter>[0];

export function noteFields(noteId: string, replica: Yjs14Replica): NoteFields {
  const identity = readIdentity(replica.doc);
  const title = readTitle(replica.doc);
  // Inline tags stay in the body; frontmatter lists the ones set there (T18).
  const tags = frontmatterTags(replica.doc);
  const description = readDescription(replica.doc);
  const ai = readAiSetting(replica.doc);
  return {
    id: noteId,
    ...(identity.key ? { key: identity.key } : {}),
    ...(title ? { title } : {}),
    ...(identity.created ? { created: identity.created } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(identity.kind && identity.kind !== 'note' ? { type: identity.kind } : {}),
    ...(description ? { description } : {}),
    ...(ai !== 'inherit' ? { [AI_DESCRIPTION_FRONTMATTER]: ai } : {}),
  };
}

/** The parts of the codec a note's markdown needs (the caller loads it when it chooses). */
export type SourceCodec = Pick<typeof Core, 'createFrontmatter' | 'schema' | 'serializeMarkdown'>;

/**
 * The open note as stored markdown (T11's source view, A1133): frontmatter plus `body`, the
 * editor's document as JSON (`editor.getJSON()`), with each wikilink written with its target's
 * current title (`links`, T16), as the git notebook writes the note's file.
 */
export function noteSourceMarkdown(
  codec: SourceCodec,
  noteId: string,
  replica: Yjs14Replica,
  body: unknown,
  links?: LinkResolver,
): string {
  const frontmatter = codec.createFrontmatter(
    noteFields(noteId, replica),
    readProperties(replica.doc),
  );
  return codec.serializeMarkdown(
    { frontmatter, doc: codec.schema.nodeFromJSON(body) },
    links ? { links } : {},
  );
}
