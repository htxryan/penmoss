/**
 * The markdown source view's text (T11), edited in place (Quanta feedback 3, item 4; A1133):
 * the frontmatter stays read-only, since the note's own fields (title, tags, pins) write it, and
 * the body is plain text typed straight into, applied to the note as a pause in typing comes and
 * when the view loses focus. While the person types, the note's own changes do not overwrite
 * what they are writing; once they leave the text it shows the note again, as stored.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { splitFrontmatter } from '@penmoss/core/frontmatter-fence';
import { sourceFindTarget, type FindTarget } from '@penmoss/editor';
import { Kbd, useKeys } from '../commands';

/** How long a pause in typing is before the body is applied to the note. */
const APPLY_AFTER_MS = 400;

function MarkdownSource({
  markdown,
  editable,
  onEdit,
  onFindTarget,
}: {
  markdown: string;
  /** False for a note that cannot be edited here: a version, or one in Trash. */
  editable: boolean;
  /** Applies an edited body to the note. */
  onEdit: (body: string) => void;
  /** Given what Find and Replace searches here (PEN-360), and null when it goes. */
  onFindTarget?: ((target: FindTarget | null) => void) | undefined;
}) {
  // The frontmatter is read-only; the body is edited (Quanta feedback 3, item 4; A1133).
  const { frontmatter, body } = splitFrontmatter(markdown);
  const bodyRef = useRef<HTMLPreElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const edited = useRef(false);
  /** Whether the person has typed since the text took the focus. */
  const touched = useRef(false);
  // The text as last typed: on unmount the element is already gone from the ref.
  const typed = useRef('');
  const onEditRef = useRef(onEdit);
  useLayoutEffect(() => {
    onEditRef.current = onEdit;
  });

  // Find and Replace searches the body's text, and a replace applies as typing does.
  useEffect(() => {
    if (!onFindTarget) return;
    onFindTarget(
      sourceFindTarget(
        () => bodyRef.current,
        (text) => onEditRef.current(text),
        editable,
      ),
    );
    return () => onFindTarget(null);
  }, [onFindTarget, editable]);

  // React does not own the body's text: it is set here, and not while the person types in it.
  useEffect(() => {
    const element = bodyRef.current;
    if (!element || element.textContent === body) return;
    const focused = element === document.activeElement;
    if (focused && touched.current) return;
    const caret = getSelection();
    const at = caret?.focusOffset ?? 0;
    element.textContent = body;
    // Focused but not typed in: a change from elsewhere shows, and the caret keeps its place.
    if (focused && element.firstChild)
      caret?.collapse(element.firstChild, Math.min(at, body.length));
  }, [body]);

  // The focus was in the note, which this hides: the text takes it, from its start, once it is
  // here (typed into before, it would be the whole note).
  const ready = markdown !== '';
  useEffect(() => {
    if (!ready) return;
    const focused = document.activeElement;
    if (focused === null || focused === document.body || focused.getClientRects().length === 0) {
      bodyRef.current?.focus({ preventScroll: true });
    }
  }, [ready]);

  const flush = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    if (!edited.current) return;
    edited.current = false;
    onEditRef.current(typed.current);
  };
  useEffect(() => () => flush(), []);

  return (
    <div className="note-markdown" data-testid="note-markdown">
      {frontmatter ? (
        <pre
          className="note-markdown-frontmatter"
          aria-label="Frontmatter"
          aria-readonly="true"
          data-testid="note-markdown-frontmatter"
        >
          {frontmatter.replace(/\n+$/, '\n')}
        </pre>
      ) : null}
      <pre
        ref={bodyRef}
        className="note-markdown-body"
        role="textbox"
        aria-multiline="true"
        aria-label="Markdown source"
        aria-readonly={editable ? undefined : 'true'}
        tabIndex={0}
        contentEditable={editable ? 'plaintext-only' : false}
        suppressContentEditableWarning
        spellCheck={false}
        data-testid="note-markdown-body"
        onInput={(event) => {
          // innerText: Enter may write a <br>, which textContent would drop.
          typed.current = event.currentTarget.innerText;
          edited.current = true;
          touched.current = true;
          if (timer.current !== null) clearTimeout(timer.current);
          timer.current = setTimeout(flush, APPLY_AFTER_MS);
        }}
        onBlur={() => {
          flush();
          touched.current = false;
          // Shows the note as stored, which may write the markdown a little differently.
          const element = bodyRef.current;
          if (element && element.textContent !== body) element.textContent = body;
        }}
      />
    </div>
  );
}

/** Full markdown source pane with read-only/edit hint and shortcut back to the editor (T11). */
export function NoteSourcePane({
  markdown,
  editable,
  onEdit,
  onFindTarget,
}: {
  readonly markdown: string;
  readonly editable: boolean;
  readonly onEdit: (body: string) => void;
  readonly onFindTarget: (target: FindTarget | null) => void;
}) {
  const sourceKeys = useKeys('note.toggleSource');
  return (
    <div className="doc note-source">
      <p className="note-source-hint" data-testid="note-markdown-hint">
        {editable
          ? 'Edit the markdown below. The frontmatter comes from the note’s title and fields.'
          : 'Read-only.'}{' '}
        {sourceKeys[0] ? (
          <>
            <Kbd combo={sourceKeys[0]} /> goes back to the editor.
          </>
        ) : null}
      </p>
      <MarkdownSource
        markdown={markdown}
        editable={editable}
        onEdit={onEdit}
        onFindTarget={onFindTarget}
      />
    </div>
  );
}
