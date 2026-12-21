/**
 * Templates and Note Composer on the phone (PEN-363, PEN-373): the messages between the app and
 * the note's page for a template put in at the caret (or into a new note), a plugin's questions
 * before it fills one, a folder's template, Extract to New Note… and the Links tab's Outgoing
 * Links. Kotlin's side is `ComposerBridge.kt`; `bridge-v1.json` holds an example of each.
 */
import type { NewNote } from './protocol-basics';

/** A template as the engine's `templateContent` gives it. */
export interface TemplatePayload {
  readonly title: string;
  readonly markdown: string;
  readonly tags: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
}

type LeaveBehindWire = 'link' | 'embed' | 'nothing';

export type ComposerToEditor =
  /** Put this template in at the caret; `fresh`: the new note made from it (its title may name it). */
  | {
      readonly v: 1;
      readonly type: 'insertTemplate';
      readonly noteId: string;
      readonly template: TemplatePayload;
      readonly fresh: boolean;
    }
  /** The answers to `templateQuestions` `request`, by name; null: cancelled. */
  | {
      readonly v: 1;
      readonly type: 'templateAnswers';
      readonly noteId: string;
      readonly request: number;
      readonly answers: Readonly<Record<string, string>> | null;
    }
  /** Extract to New Note…: say what would be taken (`extract` back). */
  | { readonly v: 1; readonly type: 'extract'; readonly noteId: string }
  /** Take it, to a new note titled `title` in `folderId` (null: the top level), leaving `leave`. */
  | {
      readonly v: 1;
      readonly type: 'extractTo';
      readonly noteId: string;
      readonly request: number;
      readonly title: string;
      readonly folderId: string | null;
      readonly leave: LeaveBehindWire;
    }
  /** The Links tab: send the note's Outgoing Links, and again as it changes. */
  | { readonly v: 1; readonly type: 'outgoing'; readonly noteId: string }
  /** Outgoing Links' Link: every mention of `target` (a note id) becomes a link to it. */
  | {
      readonly v: 1;
      readonly type: 'linkMention';
      readonly noteId: string;
      readonly target: string;
    }
  /** Outgoing Links' Create: the note a link names is made, the links pointed at it, and opened. */
  | {
      readonly v: 1;
      readonly type: 'createLinked';
      readonly noteId: string;
      readonly title: string;
    };

export type ComposerFromEditor =
  /** Template… in the + sheet: the app shows its templates. */
  | { readonly v: 1; readonly type: 'pickTemplate'; readonly noteId: string }
  /** A plugin's questions before it fills a template (Templater's `{{prompt:…}}`). */
  | {
      readonly v: 1;
      readonly type: 'templateQuestions';
      readonly noteId: string;
      readonly request: number;
      readonly plugin: string;
      readonly questions: readonly {
        readonly name: string;
        readonly label: string;
        readonly value: string;
      }[];
    }
  /** What Extract would take, titled `title`; both null when there is nothing to take. */
  | {
      readonly v: 1;
      readonly type: 'extract';
      readonly noteId: string;
      readonly request: number | null;
      readonly title: string | null;
    }
  /** The note Extract made, for the app to store in `folderId` (null: the top level). */
  | {
      readonly v: 1;
      readonly type: 'extracted';
      readonly noteId: string;
      readonly note: NewNote;
      readonly folderId: string | null;
    }
  /** The note's Outgoing Links: what it links to, and the notes it names without a link. */
  | {
      readonly v: 1;
      readonly type: 'outgoing';
      readonly noteId: string;
      readonly links: readonly { readonly noteId: string | null; readonly title: string }[];
      readonly mentions: readonly {
        readonly id: string;
        readonly title: string;
        readonly count: number;
      }[];
    };
