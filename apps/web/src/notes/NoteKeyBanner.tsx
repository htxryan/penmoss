/**
 * Sequential key chip and duplicate-key conflict banner for an open note (PEN-342, PEN-389).
 * Subscribes only to collisions for this note's key via `useKeyCollisions`, keeping `NoteView`
 * decoupled from unrelated note edits.
 */
import { displayTitle } from '@penmoss/core/titles';
import { useState } from 'react';
import { copyAppText } from '../clipboard';
import { navigate, notePath } from '../router';
import { showToast } from '../toasts';
import { useKeyCollisions, useNotes } from './hooks';
import type { NotePanelTab } from './NoteActions';

export function NoteKeyChip({
  id,
  noteKey,
}: {
  readonly id: string;
  readonly noteKey: string | null;
}) {
  const collidingNotes = useKeyCollisions(id, noteKey);
  if (!noteKey) return null;
  return (
    <div className="doc-key-row">
      <button
        type="button"
        className={collidingNotes.length > 0 ? 'pm-key-chip pm-key-chip-conflict' : 'pm-key-chip'}
        data-testid="note-key-chip"
        data-ui="item"
        data-event="note.key.copy"
        title="Copy Key"
        onClick={() => {
          void copyAppText(noteKey);
          showToast({
            text: `Copied ${noteKey}`,
            tone: 'done',
            testId: 'copy-key-toast',
          });
        }}
      >
        {noteKey}
      </button>
    </div>
  );
}

export function NoteKeyConflictBanner({
  id,
  noteKey,
  onOpenTab,
}: {
  readonly id: string;
  readonly noteKey: string | null;
  readonly onOpenTab: (tab: NotePanelTab) => void;
}) {
  const notes = useNotes();
  const collidingNotes = useKeyCollisions(id, noteKey);
  const [reassigningKey, setReassigningKey] = useState(false);

  if (!noteKey || collidingNotes.length === 0) return null;
  return (
    <div className="pm-key-conflict-banner" role="alert" data-testid="note-key-conflict">
      <div className="pm-key-conflict-text">
        <strong>Duplicate key {noteKey}</strong>
        <span>— also used by</span>
        {collidingNotes.map((other, idx) => (
          <span key={other.id}>
            {idx > 0 ? ', ' : ''}
            <button
              type="button"
              className="pm-key-conflict-link"
              data-ui="item"
              data-event="note.key.conflict-open"
              onClick={() => navigate(notePath(other.id))}
            >
              {displayTitle(other.title)}
            </button>
          </span>
        ))}
      </div>
      <div className="pm-key-conflict-actions">
        <button
          type="button"
          className="btn primary"
          disabled={reassigningKey}
          data-ui="submit"
          data-event="note.key.conflict-reassign"
          data-testid="note-key-conflict-reassign"
          onClick={() => {
            setReassigningKey(true);
            void notes
              .reassignNoteKey(id)
              .then((nextKey) => {
                showToast({
                  text: `Reassigned to ${nextKey}`,
                  tone: 'done',
                  testId: 'key-reassigned-toast',
                });
              })
              .catch((err) => {
                showToast({
                  text: err instanceof Error ? err.message : 'Could not reassign key.',
                  tone: 'error',
                });
              })
              .finally(() => setReassigningKey(false));
          }}
        >
          Reassign to Next
        </button>
        <button
          type="button"
          className="btn"
          data-ui="option"
          data-event="note.key.conflict-edit"
          data-testid="note-key-conflict-edit"
          onClick={() => {
            onOpenTab('info');
            requestAnimationFrame(() => {
              window.dispatchEvent(new CustomEvent('penmoss:edit-note-key', { detail: id }));
            });
          }}
        >
          Edit Key…
        </button>
        {collidingNotes[0] ? (
          <button
            type="button"
            className="btn"
            data-ui="item"
            data-event="note.key.conflict-open"
            data-testid="note-key-conflict-open"
            onClick={() => navigate(notePath(collidingNotes[0]!.id))}
          >
            Open Duplicate
          </button>
        ) : null}
      </div>
    </div>
  );
}
