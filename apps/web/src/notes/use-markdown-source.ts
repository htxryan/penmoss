/**
 * Markdown source view state and sync for an open note (T11, A1133).
 */
import type { CollabEditor } from '@penmoss/editor';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { NoteDirectory } from './directory';
import { markdownDoc, noteMarkdown } from './markdown';

export function useMarkdownSource({
  id,
  ready,
  links,
  editorRef,
}: {
  readonly id: string;
  readonly ready: boolean;
  readonly links: ReturnType<NoteDirectory['forNote']>;
  readonly editorRef: RefObject<CollabEditor | null>;
}) {
  /** The read-only/editable markdown source view (T11): null while the editor shows. */
  const [source, setSource] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);

  // The markdown source view follows the note (body and title, local and remote) while open.
  useEffect(() => {
    const collab = editorRef.current;
    if (!showSource || !ready || !collab) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const render = () => {
      timer = null;
      noteMarkdown(id, collab.replica, collab.editor.getJSON(), links.linkResolver()).then(
        (markdown) => {
          if (current) setSource(markdown);
        },
        (caught: unknown) => {
          console.error('[notes] could not render markdown', caught);
          if (current) setSource(`Could not render markdown: ${String(caught)}`);
        },
      );
    };
    // Coalesce a burst of updates (typing) into one render.
    const schedule = () => {
      timer ??= setTimeout(render, 50);
    };
    render();
    collab.replica.doc.on('update', schedule);
    return () => {
      current = false;
      if (timer !== null) clearTimeout(timer);
      collab.replica.doc.off('update', schedule);
    };
  }, [showSource, ready, id, links, editorRef]);

  // Back in the editor: the focus was in the source, which has gone, so the note takes it.
  const wasSource = useRef(false);
  useEffect(() => {
    if (wasSource.current && !showSource && document.activeElement === document.body) {
      editorRef.current?.editor.view.focus();
    }
    wasSource.current = showSource;
  }, [showSource, editorRef]);

  /** Applies the source view's edited body to the note (A1133). */
  const applySource = (body: string) => {
    const collab = editorRef.current;
    if (!collab || !collab.editor.isEditable) return;
    markdownDoc(body, links.linkResolver()).then(
      (doc) => {
        if (editorRef.current !== collab) return;
        if (JSON.stringify(doc) === JSON.stringify(collab.editor.getJSON())) return;
        collab.editor.commands.setContent(
          doc as Parameters<typeof collab.editor.commands.setContent>[0],
          {
            emitUpdate: true,
          },
        );
      },
      (caught: unknown) => console.error('[notes] could not read the markdown', caught),
    );
  };

  const toggleSource = () => {
    setSource(null);
    setShowSource((value) => !value);
  };
  const toggleSourceRef = useRef(toggleSource);
  useLayoutEffect(() => {
    toggleSourceRef.current = toggleSource;
  });

  return { source, showSource, applySource, toggleSourceRef };
}
