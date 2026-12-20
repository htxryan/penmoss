/**
 * What the pointer is over, for the link preview (PEN-369): a link to a note (a wikilink, a
 * key link, an embed's title, a link in embedded text, a Backlinks row, a search result, or
 * anything else marked `data-preview-note`), or a footnote reference in the note's text. Read
 * from the page alone, so every surface takes part by marking its links.
 */
import { footnoteKey } from '@penmoss/core/footnotes';

export type PreviewTarget =
  | {
      readonly kind: 'note';
      readonly element: HTMLElement;
      readonly noteId: string;
      readonly heading: string | null;
    }
  | {
      readonly kind: 'footnote';
      readonly element: HTMLElement;
      /** The definition's text, as the note shows it, or null with no definition. */
      readonly content: () => DocumentFragment | null;
      /** Its inline text (`^[…]`), which has no definition to show. */
      readonly text: string | null;
      readonly number: string;
    };

/** Links to notes, most specific first; a target inside the preview itself is never one. */
const NOTE_LINK = [
  '[data-preview-note]',
  'a.pm-wikilink[data-note-id]',
  '.pm-key-link[data-note-id]',
  '.pm-embed-content a[data-note-id]',
  '.search-hit[data-note-id]',
].join(', ');

const FOOTNOTE = 'sup.pm-footnote-ref, .pm-inline-footnote';

/** The preview's own element: links in it open, but never preview again (no nesting). */
export const PREVIEW_SELECTOR = '.pm-link-preview';

export function previewTargetOf(node: EventTarget | null): PreviewTarget | null {
  if (!(node instanceof Element)) return null;
  if (node.closest(PREVIEW_SELECTOR)) return null;
  const footnote = node.closest<HTMLElement>(FOOTNOTE);
  if (footnote?.closest('.ProseMirror')) return footnoteTarget(footnote);
  const link = node.closest<HTMLElement>(NOTE_LINK);
  if (!link) return null;
  const noteId = link.dataset['previewNote'] ?? link.dataset['noteId'];
  if (!noteId) return null;
  // A broken link names a note this device doesn't have: nothing to show.
  if (link.dataset['state'] === 'broken' || link.dataset['state'] === 'unresolved') return null;
  const heading = link.dataset['previewHeading'] ?? link.dataset['heading'] ?? null;
  return { kind: 'note', element: link, noteId, heading: heading?.trim() || null };
}

function footnoteTarget(element: HTMLElement): PreviewTarget | null {
  if (element.classList.contains('pm-inline-footnote')) {
    const face = element.querySelector<HTMLElement>('.pm-inline-footnote-face');
    // While its field is open, it is being written: no preview over it.
    if (!face) return null;
    return {
      kind: 'footnote',
      element,
      text: face.dataset['markdown'] ?? '',
      content: () => null,
      number: face.textContent?.trim() ?? '',
    };
  }
  const label = element.dataset['label'];
  if (!label) return null;
  const key = footnoteKey(label);
  const root = element.closest('.ProseMirror');
  return {
    kind: 'footnote',
    element,
    text: null,
    number: element.textContent?.trim() ?? '',
    content: () => {
      for (const definition of root?.querySelectorAll<HTMLElement>('.pm-footnote-def') ?? []) {
        if (footnoteKey(definition.dataset['label'] ?? '') !== key) continue;
        const text = definition.querySelector('.pm-footnote-text');
        if (!text) return null;
        const fragment = document.createDocumentFragment();
        for (const child of text.childNodes) fragment.append(child.cloneNode(true));
        return fragment;
      }
      return null;
    },
  };
}

/** Whether two targets are the same link, as the pointer moves within it. */
export function sameTarget(a: PreviewTarget, b: PreviewTarget): boolean {
  return a.element === b.element;
}
