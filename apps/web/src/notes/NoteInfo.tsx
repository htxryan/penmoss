/**
 * The open note's Info panel and status bar (T41, A502, A505).
 *
 * The Info panel replaced the Backlinks panel: the note's details (folder,
 * created and edited, words, characters, reading time and Token Count, each its own row since
 * T62 item 4; a periodic note's kind as a label, A572; no save status, T62 item 5),
 * its tags (edited here;
 * the row under the title is gone), its frontmatter as the markdown copy
 * carries it, then the backlinks and unlinked mentions as before.
 *
 * The status bar shows the save status, read from the sync state the app
 * already keeps (`save-status.ts`), and the fields Settings → Note pins there
 * (the counts, unset; T62 item 4); `PinnedMetadata` shows those pinned under the title. Counting happens once
 * typing pauses, off the keystroke (`NoteStats`), and only this bar and the
 * panel re-render for it, never the note view (the T31 typing budget).
 */
import { readIdentity } from '@penmoss/model/note';
import { noteKeyProblem, parseNoteKey } from '@penmoss/core/keys';
import { copyText } from '@penmoss/editor';
import type { Yjs14Replica } from '@penmoss/model/yjs14';
import type { MetadataField } from '@penmoss/core/note-metadata';
import { Icon } from '@penmoss/ui/icons';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { shortWhen } from '@penmoss/core/words';
import { useTypedLength } from '../analytics/typed';
import { NoteTags } from '../tags/NoteTags';
import { useAllSources, useSource } from '../sources/hooks';
import { useNoteMetadataSettings } from './metadata-state';
import { useNoteList, useNotes } from './hooks';
import { showToast } from '../toasts/toasts';
import { useNoteCounts, useSaveStatus, type NoteStats } from './note-stats';
import { noteFields } from '@penmoss/model/note-fields';
import type { SaveStatus } from './save-status';
import type { OpenNote } from './open-note';
import { kindLabel } from './kind';
import { gitNotebookPath, linkHandler } from '../router';
import { charactersLabel, readingLabel, wordsLabel } from '@penmoss/model/stats';
import { DescriptionSection } from './DescriptionSection';
import { PropertiesSection } from './PropertiesSection';
import { addressOf } from '../address';
import { StatusFields } from './StatusFields';
import { useFeatureOn } from '../plugins/features';

function SaveStatusLabel({ status }: { status: SaveStatus | null }) {
  const source = useSource();
  if (!status) return <span className="save-status">Opening…</span>;
  // Sync stopped: a red pill, to the notebook's page in Settings, which says why and has Sync Now
  // (finding 12 of Ryan's review of #192; the sidebar's dot leads there too, A1098).
  if (status.state === 'stopped' && source?.kind === 'git') {
    const path = gitNotebookPath(source.id);
    return (
      <a
        className="save-status"
        data-state={status.state}
        data-ui="item"
        data-event="note.status.save-status"
        href={addressOf(path)}
        title={status.hint}
        aria-label={`${status.label}: ${status.hint}`}
        onClick={linkHandler(path)}
      >
        <Icon name="warning" size={12} />
        {status.label}
      </a>
    );
  }
  return (
    <span className="save-status" data-state={status.state} title={status.hint}>
      <span className="dot" aria-hidden="true" />
      {status.label}
    </span>
  );
}

/**
 * Sync Now beside Saved Locally (A1629): the bar's full height, as its other controls are. It
 * syncs every git notebook this window holds, so every change not pushed yet goes, not only this
 * note's.
 */
export function SyncNowButton() {
  const { all } = useAllSources();
  return (
    <button
      type="button"
      className="icon-btn status-sync-now"
      data-ui="item"
      data-event="note.status.sync-now"
      data-testid="status-sync-now"
      aria-label="Sync Now"
      data-tip="Sync Now"
      onClick={() => {
        for (const source of all) source.syncNow();
      }}
    >
      <Icon name="refresh" size={14} />
    </button>
  );
}

/** The save states worth interrupting for: not saved, or sync stopped. */
const ANNOUNCED: ReadonlySet<SaveStatus['state']> = new Set(['error', 'stopped']);

/**
 * The bar along the bottom of the note: its save status on the left, the fields pinned to it on
 * the right (T62 item 4; Words, Characters and Reading Time unset), a selection's counts in place
 * of the note's. Hidden on a phone, where the format bar sits there; the Info panel has the same
 * facts.
 */
export function StatusBar({
  noteId,
  note,
  replica,
  folder,
  stats,
}: {
  noteId: string;
  note: OpenNote | null;
  replica: Yjs14Replica | null;
  folder: readonly string[];
  stats: NoteStats;
}) {
  const status = useSaveStatus(note);
  const bar = useRef<HTMLElement>(null);
  const slot = useRef<HTMLSpanElement>(null);
  const { selection } = useNoteCounts(stats);
  const { statusBar } = useNoteMetadataSettings();
  const texts = useFieldTexts(noteId, replica, folder, stats);
  const counted = (field: MetadataField) =>
    field === 'words' || field === 'characters' || field === 'reading';
  const shown = statusBar.filter(
    (field): field is TextField =>
      field !== 'tags' && field !== 'description' && !(selection && counted(field)),
  );
  return (
    <footer ref={bar} className="status-bar" data-testid="status-bar" aria-label="Note status">
      {/* First, so Sync Stopped's band keeps the bar's left edge (R2-6). Where the note is, the
          sidebar and its tab show; the bar no longer does (A1587). */}
      <span
        ref={slot}
        className="save-status-slot"
        data-testid="save-status"
        data-state={status?.state ?? 'opening'}
      >
        <SaveStatusLabel status={status} />
        {status?.state === 'local' ? <SyncNowButton /> : null}
      </span>
      {/* Read out only when it needs attention, never for routine saving and syncing (T41 review). */}
      <span className="sr-only" role="status" data-testid="save-alert">
        {status && ANNOUNCED.has(status.state) ? `${status.label}. ${status.hint}` : ''}
      </span>
      <StatusFields
        bar={bar}
        before={slot}
        fields={[
          ...shown.flatMap((field) =>
            texts[field] ? [{ key: field, content: texts[field] }] : [],
          ),
          ...(selection && statusBar.some(counted)
            ? [
                {
                  key: 'selection',
                  testId: 'selection-counts',
                  content: `${wordsLabel(selection.words)} and ${charactersLabel(selection.characters)} selected`,
                },
              ]
            : []),
        ]}
      />
    </footer>
  );
}

/**
 * The fields pinned under the title (T62 item 4), each as one short label in a row; Tags as
 * their chips with + to add one. Nothing when none is pinned.
 */
export function PinnedMetadata({
  noteId,
  replica,
  folder,
  stats,
  addingTag,
  onAddingTag,
}: {
  noteId: string;
  replica: Yjs14Replica | null;
  folder: readonly string[];
  stats: NoteStats;
  addingTag: boolean;
  onAddingTag: (adding: boolean) => void;
}) {
  const { underTitle } = useNoteMetadataSettings();
  const texts = useFieldTexts(noteId, replica, folder, stats);
  const entry = useNoteList().find((item) => item.id === noteId);
  const fields = useNoteDetails(noteId, replica)?.fields ?? {};
  if (underTitle.length === 0) return null;
  const frontmatterTags = Array.isArray(fields['tags']) ? (fields['tags'] as string[]) : [];
  const details = underTitle.filter(
    (field): field is TextField => field !== 'tags' && field !== 'description' && !!texts[field],
  );
  const description = typeof fields['description'] === 'string' ? fields['description'] : '';
  const showDescription = underTitle.includes('description') && description !== '';
  if (details.length === 0 && !underTitle.includes('tags') && !showDescription) return null;
  return (
    <div className="doc-meta" data-testid="pinned-metadata">
      {details.length > 0 ? (
        <span className="doc-meta-details">
          {details.map((field) => (
            <span key={field} className="doc-meta-field" data-field={field}>
              {texts[field]}
            </span>
          ))}
        </span>
      ) : null}
      {underTitle.includes('tags') ? (
        <NoteTags
          replica={replica}
          inline={(entry?.tags ?? []).filter((tag) => !frontmatterTags.includes(tag))}
          adding={addingTag}
          onAdding={onAddingTag}
        />
      ) : null}
      {showDescription ? (
        <p className="doc-meta-description" data-field="description" title="Description">
          {description}
        </p>
      ) : null}
    </div>
  );
}

/** When `iso` (frontmatter `created`, with its offset) was, in this device's words. */
function createdLabel(iso: string | undefined): string {
  if (!iso) return 'Unknown';
  const time = Date.parse(iso);
  return Number.isFinite(time) ? shortWhen(time) : iso;
}

/** The details, read from the note's document at most every 300 ms while it changes (not per keystroke). */
function useNoteDetails(noteId: string, replica: Yjs14Replica | null) {
  const [details, setDetails] = useState<{
    readonly key: string;
    readonly fields: Record<string, unknown>;
    readonly period: string | null;
    readonly replica: Yjs14Replica;
  } | null>(null);
  useEffect(() => {
    if (!replica) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = () => {
      timer = null;
      const fields = noteFields(noteId, replica) as unknown as Record<string, unknown>;
      const period = readIdentity(replica.doc).period ?? null;
      const key = JSON.stringify([fields, period]);
      setDetails((current) =>
        current?.key === key && current.replica === replica
          ? current
          : { key, fields, period, replica },
      );
    };
    read();
    const off = replica.onUpdate(() => {
      timer ??= setTimeout(read, 300);
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [noteId, replica]);
  // Only the shown replica's details (none while the note is closed or reopening).
  return details && details.replica === replica ? details : null;
}

type TextField = MetadataField;

/** Each field's value as a short label, as the status bar and the row under the title show it. */
function useFieldTexts(
  noteId: string,
  replica: Yjs14Replica | null,
  folder: readonly string[],
  stats: NoteStats,
): Readonly<Record<TextField, string | undefined>> {
  const entry = useNoteList().find((item) => item.id === noteId);
  const notebook = useNoteNotebookName();
  const details = useNoteDetails(noteId, replica);
  const { doc, fields } = useNoteCounts(stats);
  const created = details?.fields['created'];
  return {
    // The plugins' note fields (PEN-389): Token Count's `tokens`.
    ...fields,
    notebook,
    folder: folder.length > 0 ? folder.join(' / ') : 'Top level',
    created: details
      ? `Created ${createdLabel(typeof created === 'string' ? created : undefined)}`
      : '',
    edited: entry?.updatedAt ? `Edited ${shortWhen(entry.updatedAt)}` : '',
    words: doc ? wordsLabel(doc.words) : '',
    characters: doc ? charactersLabel(doc.characters) : '',
    reading: doc ? readingLabel(doc.minutes) : '',
  };
}

/** The note's notebook: its git notebook's name. */
function useNoteNotebookName(): string {
  return useSource()?.name ?? '';
}

/** The Info panel, the side panel's Metadata tab since T51 (A936), beside the note (below it on narrow windows and phones). */
export function InfoPanel({
  kind: shown = 'note',
  noteId,
  replica,
  folder,
  stats,
  addingTag,
  onAddingTag,
}: {
  /** A base's Metadata (PEN-311 item 11): its details, with no tags, properties or text. */
  kind?: 'note' | 'base';
  noteId: string;
  replica: Yjs14Replica | null;
  /** The folders the note is in, outermost first; empty at the top level. */
  folder: readonly string[];
  stats: NoteStats;
  addingTag: boolean;
  onAddingTag: (adding: boolean) => void;
}) {
  const id = useId();
  const notes = useNotes();
  const noteList = useNoteList();
  const entry = noteList.find((item) => item.id === noteId);
  const currentKey = entry?.key ?? null;
  // The Key row while Note Keys is on in the note's notebook (PEN-389).
  const keysOn = useFeatureOn('noteKeys');
  const [keyEdit, setKeyEdit] = useState<{
    readonly noteId: string;
    readonly draft: string;
    readonly error: string | null;
  } | null>(null);
  const editingKey = keyEdit?.noteId === noteId;
  const draftKey = editingKey ? keyEdit.draft : '';
  const keyError = editingKey ? keyEdit.error : null;
  const editKeyButtonRef = useRef<HTMLButtonElement>(null);
  const typedKey = useTypedLength('noteKey', 'name', draftKey);
  useEffect(() => {
    const onRequestEdit = (event: Event) => {
      const targetId = (event as CustomEvent<string>).detail;
      if (targetId !== noteId) return;
      setKeyEdit({ noteId, draft: currentKey ?? '', error: null });
    };
    window.addEventListener('penmoss:edit-note-key', onRequestEdit);
    return () => window.removeEventListener('penmoss:edit-note-key', onRequestEdit);
  }, [noteId, currentKey]);
  const notebookName = useNoteNotebookName();
  const gitNotebooks = useAllSources().all.length;
  const details = useNoteDetails(noteId, replica);
  const { doc, fields: counted } = useNoteCounts(stats);
  const { pluginFields } = useNoteMetadataSettings();
  const fields = details?.fields ?? {};
  const kind = kindLabel(fields['type']);
  const frontmatterTags = Array.isArray(fields['tags']) ? (fields['tags'] as string[]) : [];
  const inline = (entry?.tags ?? []).filter((tag) => !frontmatterTags.includes(tag));
  return (
    <section className="note-info" aria-labelledby={`${id}-h`} data-testid="note-info">
      <h2 id={`${id}-h`} className="info-heading">
        Metadata
      </h2>
      {kind ? (
        <p className="info-kind" data-testid="info-kind">
          <span className="chip">{kind}</span>
          {details?.period ? <span className="muted">{details.period}</span> : null}
        </p>
      ) : null}
      {/* Layout A (Ryan, 20 Nov 2026; PEN-161): Tags, then Description, then Details, then Backlinks;
          Properties (PEN-208) between Tags and Description, as the file has them. */}
      {shown === 'base' ? null : (
        <>
          <h3 className="info-subheading">Tags</h3>
          <NoteTags
            replica={replica}
            inline={inline}
            adding={addingTag}
            onAdding={onAddingTag}
            button="btn"
          />
          {inline.length > 0 ? (
            <p className="info-inline-tags muted" data-testid="info-inline-tags">
              In the text: {inline.map((tag) => `#${tag}`).join(' ')}
            </p>
          ) : null}
          <PropertiesSection replica={replica} noteId={noteId} />
          <DescriptionSection noteId={noteId} replica={replica} />
        </>
      )}
      <h3 className="info-subheading">Details</h3>
      <dl className="info-list" data-testid="note-details">
        {/* Which notebook, so its repository; only once there are other notebooks. */}
        {gitNotebooks > 1 ? (
          <>
            <dt>Notebook</dt>
            <dd data-testid="info-notebook">{notebookName}</dd>
          </>
        ) : null}
        {shown === 'base' || !keysOn ? null : (
          <>
            <dt>Key</dt>
            <dd data-testid="info-key">
              {editingKey ? (
                <form
                  className="info-key-row"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const trimmed = draftKey.trim();
                    if (!trimmed) {
                      void notes
                        .setNoteKey(noteId, null)
                        .then(() => {
                          setKeyEdit(null);
                        })
                        .catch((err) => {
                          setKeyEdit({
                            noteId,
                            draft: draftKey,
                            error: err instanceof Error ? err.message : 'Could not update key.',
                          });
                        });
                      return;
                    }
                    const problem = noteKeyProblem(trimmed);
                    if (problem) {
                      setKeyEdit({ noteId, draft: draftKey, error: problem });
                      return;
                    }
                    const canonical = parseNoteKey(trimmed)!.key;
                    void notes
                      .setNoteKey(noteId, canonical)
                      .then(() => {
                        setKeyEdit(null);
                      })
                      .catch((err) => {
                        setKeyEdit({
                          noteId,
                          draft: draftKey,
                          error: err instanceof Error ? err.message : 'Could not update key.',
                        });
                      });
                  }}
                >
                  <input
                    className="input info-key-input"
                    aria-label="Note Key"
                    value={draftKey}
                    placeholder="PEN-1"
                    autoFocus
                    data-testid="info-key-input"
                    {...typedKey}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        setKeyEdit(null);
                        requestAnimationFrame(() => editKeyButtonRef.current?.focus());
                      }
                    }}
                    onChange={(event) => {
                      setKeyEdit({
                        noteId,
                        draft: event.target.value.toUpperCase(),
                        error: null,
                      });
                    }}
                  />
                  <button
                    type="submit"
                    className="btn primary"
                    data-ui="submit"
                    data-event="note.info.key-save"
                    data-testid="info-key-save"
                  >
                    Save
                  </button>
                  {currentKey ? (
                    <button
                      type="button"
                      className="btn"
                      data-ui="submit"
                      data-event="note.info.key-clear"
                      data-testid="info-key-clear"
                      onClick={() => {
                        void notes
                          .setNoteKey(noteId, null)
                          .then(() => {
                            setKeyEdit(null);
                          })
                          .catch((err) => {
                            setKeyEdit({
                              noteId,
                              draft: draftKey,
                              error: err instanceof Error ? err.message : 'Could not clear key.',
                            });
                          });
                      }}
                    >
                      Clear
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn"
                    data-ui="dismiss"
                    data-event="note.info.key-cancel"
                    onClick={() => {
                      setKeyEdit(null);
                      requestAnimationFrame(() => editKeyButtonRef.current?.focus());
                    }}
                  >
                    Cancel
                  </button>
                  {keyError ? (
                    <span className="error" role="alert">
                      {keyError}
                    </span>
                  ) : null}
                </form>
              ) : (
                <div className="info-key-row">
                  {currentKey ? (
                    <button
                      type="button"
                      className="pm-key-chip"
                      data-ui="item"
                      data-event="note.info.key-copy"
                      title="Copy Key"
                      onClick={() => {
                        void copyText(document, currentKey);
                        showToast({
                          text: `Copied ${currentKey}`,
                          tone: 'done',
                          testId: 'copy-key-toast',
                        });
                      }}
                    >
                      {currentKey}
                    </button>
                  ) : (
                    <span className="muted">None</span>
                  )}
                  <button
                    ref={editKeyButtonRef}
                    type="button"
                    className="info-key-action"
                    data-ui="option"
                    data-event="note.info.key-edit"
                    data-testid="info-key-edit"
                    onClick={() => {
                      setKeyEdit({ noteId, draft: currentKey ?? '', error: null });
                    }}
                  >
                    {currentKey ? 'Edit' : 'Set Key'}
                  </button>
                </div>
              )}
            </dd>
          </>
        )}
        <dt>Folder</dt>
        <dd data-testid="info-folder">{folder.length > 0 ? folder.join(' / ') : 'Top level'}</dd>
        {shown === 'base' ? null : (
          <>
            <dt>Created</dt>
            <dd data-testid="info-created">
              {createdLabel(typeof fields['created'] === 'string' ? fields['created'] : undefined)}
            </dd>
          </>
        )}
        <dt>Edited</dt>
        <dd data-testid="info-edited">{entry?.updatedAt ? shortWhen(entry.updatedAt) : '—'}</dd>
        {/* No Saved row: it changed with every keystroke (T62 item 5); the status bar has it.
            Length is three rows, one per count (T62 item 4). A base has no text to count. */}
        {shown === 'base' ? null : (
          <>
            <dt>Words</dt>
            <dd data-testid="info-words">{doc ? doc.words.toLocaleString('en-US') : '…'}</dd>
            <dt>Characters</dt>
            <dd data-testid="info-characters">
              {doc ? doc.characters.toLocaleString('en-US') : '…'}
            </dd>
            <dt>Reading Time</dt>
            <dd data-testid="info-reading">
              {doc ? (doc.minutes > 0 ? `${doc.minutes} min` : '—') : '…'}
            </dd>
            {/* The plugins' note fields (PEN-389), such as Token Count's estimate. */}
            {pluginFields.map((field) => (
              <Fragment key={field.id}>
                <dt>{field.title}</dt>
                <dd data-testid={`info-${field.id}`}>{counted[field.id] ?? '…'}</dd>
              </Fragment>
            ))}
          </>
        )}
        {/* The frontmatter shown nowhere else (PEN-161): the note's id. */}
        <dt>ID</dt>
        <dd className="info-id" data-testid="info-id">
          {typeof fields['id'] === 'string' ? fields['id'] : noteId}
        </dd>
      </dl>
    </section>
  );
}
