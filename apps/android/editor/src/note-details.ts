/**
 * What the Metadata sheet shows of a document and changes on it (NT23, PEN-161, PEN-208 T3): the
 * same for a note in the editor page (`host-notes.ts`, `host-note-actions.ts`) and a plugin's item
 * in its own page (`plugin-host.ts`), as the Mac's Metadata tab is one panel for both.
 */
import {
  convertPropertyValue,
  type Property,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  propertyFromInput,
  propertyNameMessage,
  propertyNameProblem,
  propertyTypeOf,
} from '@penmoss/core/properties';
import { normaliseTag } from '@penmoss/core/tags';
import {
  answerDescriptionAsk,
  descriptionAsks,
  descriptionAuthor,
  readAiSetting,
  readDescription,
  setAiSetting,
  setHandDescription,
} from '@penmoss/model/description';
import { readIdentity, readTitle } from '@penmoss/model/note';
import {
  propertyProblem,
  readProperties,
  readProperty,
  removeProperty,
  renameProperty,
  setProperty,
} from '@penmoss/model/properties';
import { frontmatterTags, setFrontmatterTag } from '@penmoss/model/tags';
import type * as Y from '@y/y';
import { frontmatterValue, INVALID_TAG } from './host-support';
import type { FromEditor, InfoProperty, ToEditor } from './protocol';

/** A property as the Metadata sheet shows it (`InfoProperty`, PEN-208 T3). */
function infoProperty(property: Property): InfoProperty {
  const { name, value } = property;
  const type = propertyTypeOf(property);
  const text =
    value === null
      ? ''
      : typeof value === 'string'
        ? value
        : typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : JSON.stringify(value);
  return {
    name,
    propertyType: type,
    text: type === 'list' ? '' : text,
    items: type === 'list' ? (value as readonly string[]) : [],
    lossy: PROPERTY_TYPES.filter((to) => to !== type && !convertPropertyValue(value, to).lossless),
  };
}

type NoteInfo = Extract<FromEditor, { type: 'noteInfo' }>;

/** A document's part of `noteInfo`: all but what only an editor knows (its links and footnotes). */
export function noteDetails(
  noteId: string,
  doc: Y.Doc,
): Omit<NoteInfo, 'v' | 'type' | 'noteId' | 'links' | 'unresolved' | 'footnotes'> {
  const identity = readIdentity(doc);
  const title = readTitle(doc);
  const tags = frontmatterTags(doc);
  const kind = identity.kind ?? 'note';
  const values: Record<string, unknown> = {
    id: noteId,
    ...(title ? { title } : {}),
    ...(identity.created ? { created: identity.created } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(kind !== 'note' ? { type: kind } : {}),
  };
  return {
    created: identity.created ?? null,
    kind,
    period: identity.period ?? null,
    fields: Object.entries(values).map(([key, value]) => ({ key, value: frontmatterValue(value) })),
    description: readDescription(doc),
    descriptionBy: descriptionAuthor(doc),
    ai: readAiSetting(doc),
    descriptionAsks: descriptionAsks(doc),
    properties: readProperties(doc).map(infoProperty),
  };
}

/** A change the Metadata sheet or the tag sheet asks for. */
export type DetailsChange = Extract<
  ToEditor,
  {
    type:
      | 'setTag'
      | 'setDescription'
      | 'setAiDescription'
      | 'answerDescription'
      | 'setProperty'
      | 'renameProperty'
      | 'retypeProperty'
      | 'removeProperty';
  }
>;

/**
 * Makes a change on the document as the Mac's Metadata tab does, or says why it can't be made (a
 * name Penmoss keeps, a Number that isn't one) and changes nothing. A tag is an attribute of its
 * own (`setFrontmatterTag`), so two devices tagging at once keep both.
 */
export function changeDetails(doc: Y.Doc, message: DetailsChange): string | null {
  switch (message.type) {
    case 'setTag': {
      const tag = normaliseTag(message.tag);
      if (!tag) return INVALID_TAG;
      setFrontmatterTag(doc, tag, message.on);
      return null;
    }
    case 'setDescription':
      // Asked about only while AI Descriptions could rewrite it: the page asks whenever the note
      // itself does not say Off, and the sheet shows the question only while it comes to On.
      setHandDescription(doc, message.text, {
        ask: readAiSetting(doc) !== 'off' && message.text.trim() !== '',
      });
      return null;
    case 'setAiDescription':
      setAiSetting(doc, message.value);
      return null;
    case 'answerDescription':
      answerDescriptionAsk(doc, message.answer);
      return null;
    case 'setProperty': {
      const { name, propertyType } = message;
      const value = propertyFromInput(
        propertyType,
        propertyType === 'list' || propertyType === 'multiselect' ? message.items : message.input,
      );
      if (value === undefined) {
        return `“${message.input}” isn’t a ${PROPERTY_TYPE_NAMES[propertyType].toLowerCase()}.`;
      }
      const problem = propertyProblem(doc, name, value);
      if (!problem) setProperty(doc, name, value, null, propertyType);
      return problem;
    }
    case 'renameProperty': {
      const { from, to } = message;
      if (from === to) return null;
      const problem =
        propertyNameProblem(to) ??
        (readProperty(doc, to) !== undefined ? propertyNameMessage('taken', to) : null);
      if (!problem) renameProperty(doc, from, to);
      return problem;
    }
    case 'retypeProperty': {
      const current = readProperties(doc).find((each) => each.name === message.name);
      if (!current) return null;
      const converted = convertPropertyValue(current.value, message.propertyType);
      setProperty(doc, message.name, converted.value, null, message.propertyType);
      return null;
    }
    case 'removeProperty':
      removeProperty(doc, message.name);
      return null;
  }
}
