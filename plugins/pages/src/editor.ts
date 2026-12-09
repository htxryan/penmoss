/**
 * The Source editor's CodeMirror (PEN-297 T6): the page's files in the app's code colours (its
 * `--pm-code-*` tokens, which every frame gets), with the language each file's name says.
 */
import { autocompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState, type Extension } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword], color: 'var(--pm-code-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--pm-code-string)' },
  {
    tag: [t.comment, t.lineComment, t.blockComment],
    color: 'var(--pm-code-comment)',
    fontStyle: 'italic',
  },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--pm-code-number)' },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName)],
    color: 'var(--pm-code-function)',
  },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--pm-code-type)' },
  { tag: [t.variableName, t.propertyName], color: 'var(--pm-code-variable)' },
  { tag: [t.tagName, t.attributeName, t.angleBracket], color: 'var(--pm-code-tag)' },
  { tag: [t.attributeValue], color: 'var(--pm-code-string)' },
  { tag: [t.meta, t.punctuation, t.separator, t.bracket], color: 'var(--pm-code-meta)' },
]);

const look = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--pm-fg)',
    backgroundColor: 'var(--pm-bg)',
    fontSize: '13px',
  },
  '.cm-scroller': { fontFamily: 'var(--font-mono, ui-monospace, monospace)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--pm-fg)' },
  '.cm-gutters': {
    backgroundColor: 'var(--pm-bg)',
    color: 'var(--pm-muted)',
    border: 'none',
  },
  '.cm-activeLine': { backgroundColor: 'var(--pm-hover, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--pm-fg)' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--pm-accent-soft)',
  },
  '.cm-cursor': { borderLeftColor: 'var(--pm-fg)' },
  '.cm-matchingBracket': { backgroundColor: 'var(--pm-accent-softer, transparent)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--pm-raised)',
    color: 'var(--pm-fg)',
    border: '1px solid var(--pm-border)',
  },
  '.cm-panels': { backgroundColor: 'var(--pm-raised)', color: 'var(--pm-fg)' },
});

/** The language a file's name says, or none. */
export function languageOf(path: string): Extension {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  switch (ext) {
    case 'html':
    case 'htm':
      return html();
    case 'css':
      return css();
    case 'js':
    case 'mjs':
      return javascript();
    case 'ts':
      return javascript({ typescript: true });
    case 'jsx':
      return javascript({ jsx: true });
    case 'json':
      return json();
    default:
      return [];
  }
}

/** A file's editor state: its text, its language, and `onChange` told of each edit. */
export function fileState(path: string, text: string, extensions: Extension[]): EditorState {
  return EditorState.create({
    doc: text,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      syntaxHighlighting(colours),
      look,
      EditorView.lineWrapping,
      EditorState.tabSize.of(2),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        indentWithTab,
      ]),
      languageOf(path),
      ...extensions,
    ],
  });
}
