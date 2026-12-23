import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { displayTitle } from '@penmoss/core/titles';
import { writeFromBelow } from './click-below';
import { handleNoteBodyClick } from './in-app-link';
import { PinnedMetadata, StatusBar } from './NoteInfo';
import { useNoteMetadataSettings } from './metadata-state';
import { CommentPopover } from './CommentPopover';
import { showToast } from '../toasts';
import { NoteStats } from './note-stats';
import { useNoteEntry, useNotes } from './hooks';
import { useDirectory } from './directory-hooks';
import { WebBaseEmbeds } from '../bases';
import { NoteSourcePane } from './MarkdownSource';
import { FindBar } from './FindBar';
import { noteOpened } from '../sidebar';
import { fitHeight } from './title-field';
import { useNoteEditor } from './note-editor';
import { PeriodNav } from '../journal';
import { InTrashNotice } from './InTrashNotice';
import { UnsupportedNote } from './UnsupportedNote';
import { AppBar, TitleBarLead, useNarrowWindow } from '../shell';
import { useNoteUsage, useScrollArea } from '../analytics';
import { NoteActions } from './NoteActions';
import { NoteTopBar } from './NoteTopBar';
import { NoteSidePanel } from './NoteSidePanel';
import { useNoteFolderId, useNoteFolders, useWorkspace } from '../workspace';
import { useSource, useSourcesState } from '../sources';
import { noteFieldAsker, useFeatureOn } from '../plugins';
import { PhoneFormatBar } from './PhoneFormatBar';
import { useShowTag } from '../search';
import { useFullWidth } from './width';
import { useTabScroll } from '../tabs';
import { noteSymbolSource, symbolSource } from './symbols';
import { NoteKeyChip, NoteKeyConflictBanner } from './NoteKeyBanner';
import { useNoteComments } from './use-note-comments';
import { useTitleField } from './use-title-field';
import { useSidePanel } from './use-note-panel';
import { useMarkdownSource } from './use-markdown-source';
import { useNoteJumps } from './use-note-jumps';
import { useNoteCommands } from './use-note-commands';

/** How long a copy's toast shows. */
const COPIED_MS = 2500;

/** "Copied as Markdown" after an explicit copy (T15), in the window's toast stack (PEN-63). */
function showCopied(text: string, ok: boolean): void {
  showToast({ text, tone: ok ? 'done' : 'error', testId: 'copy-status', ms: COPIED_MS });
}

/**
 * One open note: the title field above the TipTap body, both bound to the
 * note's replica. The replica is restored from IndexedDB before the editor
 * mounts, and syncing starts only after that, so a reload shows the note
 * without waiting for the network (A7). Pasted and dropped images are stored
 * on this device first and upload in the background (T10).
 */
export function NoteView({
  id,
  heading = null,
  task = null,
  nav,
  actions,
  onDeleted,
  preview = false,
}: {
  id: string;
  heading?: string | null;
  /** 0-based task index from `/notes/<id>?task=<index>` (PEN-214): scroll to and highlight it. */
  task?: number | null;
  /** In place of the breadcrumbs: a note window's Back and Forward (T45, A710). */
  nav?: ReactNode;
  /** Before the top bar's and the app bar's own actions: a note window's pin in the Mac app (T46, A720). */
  actions?: ReactNode;
  /** After Move to Trash; by default the app goes home (a note window stays, T45). */
  onDeleted?: () => void;
  /**
   * Drawn in a Settings preview (A1564), inert: the note as it shows, but its showing is not
   * the person's. It is not marked as opened, names no window, takes no title focus, and its
   * panel starts as Settings → Note → Note Panel says, whatever this note last had, writing no
   * memory of its own.
   */
  preview?: boolean;
}) {
  const notes = useNotes();
  const directory = useDirectory();
  const lead = useContext(TitleBarLead);
  const links = useMemo(() => directory.forNote(id), [directory, id]);
  const workspace = useWorkspace();
  const noteSource = useSource();
  const bases = useMemo(
    () => new WebBaseEmbeds({ noteId: id, notes, workspace, links, source: noteSource }),
    [id, notes, workspace, links, noteSource],
  );

  const articleRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);

  const showTag = useShowTag();
  const [fullWidth] = useFullWidth();
  const [addingTag, setAddingTag] = useState(false);
  const tagsPinned = useNoteMetadataSettings().underTitle.includes('tags');
  const [panelAddingTag, setPanelAddingTag] = useState(false);
  const stats = useMemo(() => new NoteStats(), []);
  const phone = useNarrowWindow();

  // Subscribe only to this note's entry so edits to other notes never re-render NoteView (PEN-408).
  const entry = useNoteEntry(id);
  const title = entry?.title ?? '';
  const keysOn = useFeatureOn('noteKeys');
  const noteKey = keysOn ? (entry?.key ?? null) : null;
  const folderId = useNoteFolderId(id);
  const trail = useNoteFolders(id);

  const noteNotebookId = noteSource?.id ?? null;
  const symbols = useMemo(
    () => noteSymbolSource(symbolSource(workspace), noteNotebookId),
    [workspace, noteNotebookId],
  );
  const topNotebook = noteSource?.name;
  const openSources = useSourcesState();
  const sourceCrumb = openSources.all.length > 1 && noteSource ? noteSource.name : null;

  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const {
    titleRef,
    slotRef,
    editorRef,
    editor,
    ready,
    replica,
    shownNote,
    error,
    unsupported,
    enterBody,
    dontKeep,
  } = useNoteEditor({ id, links, bases, symbols, onNotice: setNotice, onCopied: showCopied });

  const panel = useSidePanel({ id, replica, measureRef: articleRef, preview });

  const comments = useNoteComments({
    id,
    ready,
    hasReplica: replica !== null,
    threads: panel.threads,
    editorRef,
    slotRef,
    showPanel: panel.showPanel,
    showComments: panel.showComments,
  });

  const { onTitlePaste, onTitleDrop, onTitleKeyDown } = useTitleField({
    id,
    notes,
    preview,
    titleRef,
    slotRef,
    enterBody,
  });

  const { source, showSource, applySource, toggleSourceRef } = useMarkdownSource({
    id,
    ready,
    links,
    editorRef,
  });

  const commands = useNoteCommands({
    id,
    title,
    editor,
    ready,
    replica,
    showSource,
    tagsPinned,
    editorRef,
    titleRef,
    toggleSourceRef,
    dontKeep,
    onDeleted,
    openTab: panel.openTab,
    setAddingTag,
    setNotice,
    showCopied,
  });

  // The recent-notes switcher (T20) orders notes by when this device last opened them.
  useEffect(() => {
    if (!preview) noteOpened(id, Date.now());
  }, [id, preview]);

  // The window (or tab) is named after the note.
  useEffect(() => {
    if (preview) return;
    document.title = `${noteKey ? `${noteKey} ` : ''}${displayTitle(title)} – Penmoss`;
    return () => {
      document.title = 'Penmoss';
    };
  }, [title, noteKey, preview]);

  // The counts follow the note's editor while it shows (T41).
  useEffect(() => {
    const collab = editorRef.current;
    if (!ready || !collab) return;
    return stats.attach(collab.editor, noteFieldAsker(noteSource));
  }, [ready, stats, editorRef, noteSource]);

  useTabScroll(panel.tabPage, scrollRef, ready, heading !== null || task !== null);
  useScrollArea(preview ? null : 'note', scrollRef, id);
  useNoteUsage(preview ? null : editor, id, titleRef, folderId);
  useNoteJumps({ ready, heading, task, editorRef });

  return (
    <article
      ref={articleRef}
      className="note"
      data-testid="note-view"
      data-ready={ready ? 'true' : 'false'}
      data-width={fullWidth ? 'full' : undefined}
    >
      <AppBar
        title={title}
        path={trail}
        {...(topNotebook !== undefined ? { notebook: topNotebook } : {})}
      >
        {/* Below 700 px the top bar hides: the app bar carries its actions (a note window's pin). */}
        {actions}
        <NoteActions
          source={showSource}
          tab={panel.shownTab}
          pinned={commands.pinned}
          canOpenInBrowser={commands.canOpenInBrowser}
        />
      </AppBar>
      <NoteTopBar
        id={id}
        lead={lead}
        nav={nav}
        sourceCrumb={sourceCrumb}
        trail={trail}
        title={title}
        actions={actions}
        showSource={showSource}
        shownTab={panel.shownTab}
        pinned={commands.pinned}
        fullWidth={fullWidth}
        canOpenInBrowser={commands.canOpenInBrowser}
      />
      {commands.findRequest && commands.findTarget && !preview ? (
        <FindBar
          target={commands.findTarget}
          request={commands.findRequest}
          onClose={() => commands.setFindRequest(null)}
        />
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="notice" role="status" data-testid="note-notice">
          {notice}
        </p>
      ) : null}
      <InTrashNotice id={id} what="note" />
      <div
        ref={columnsRef}
        className="note-columns"
        data-panel={panel.showPanel ? 'open' : 'closed'}
        data-over={panel.panelOver ? '' : undefined}
        data-tab={panel.shownTab ?? undefined}
        style={{ '--pm-panel-width': `${panel.panelWidth}rem` } as CSSProperties}
      >
        <div
          ref={scrollRef}
          className="note-scroll"
          data-testid="note-scroll"
          onClick={(event) => writeFromBelow(event, ready ? (editor?.editor ?? null) : null)}
        >
          {showSource ? (
            <NoteSourcePane
              markdown={source ?? ''}
              editable={editor?.editor.isEditable !== false}
              onEdit={applySource}
              onFindTarget={commands.setSourceFindTarget}
            />
          ) : null}
          <div className="doc" hidden={showSource}>
            <PeriodNav replica={replica} />
            <NoteKeyChip id={id} noteKey={noteKey} />
            <textarea
              ref={titleRef}
              className="doc-title"
              dir="auto"
              rows={1}
              aria-label="Title"
              aria-multiline="false"
              placeholder="Untitled"
              autoComplete="off"
              spellCheck
              onKeyDown={onTitleKeyDown}
              onPaste={onTitlePaste}
              onDrop={onTitleDrop}
              onInput={(event) => fitHeight(event.currentTarget)}
              data-testid="note-title"
            />
            <NoteKeyConflictBanner id={id} noteKey={noteKey} onOpenTab={panel.openTab} />
            <PinnedMetadata
              noteId={id}
              replica={replica}
              folder={trail}
              stats={stats}
              addingTag={tagsPinned && addingTag}
              onAddingTag={setAddingTag}
            />
            {unsupported ? (
              <UnsupportedNote types={unsupported.types} text={unsupported.text} />
            ) : null}
            <div
              ref={slotRef}
              hidden={unsupported !== null}
              className="note-body"
              data-testid="note-body"
              onClick={(event) => handleNoteBodyClick(event, openSources.all, showTag)}
            />
            {comments.floating && replica && ready && !showSource ? (
              <CommentPopover
                key={
                  comments.floating.kind === 'thread'
                    ? comments.floating.id
                    : JSON.stringify(comments.floating.draft.anchor)
                }
                editor={editor?.editor ?? null}
                noteId={id}
                replica={replica}
                threads={comments.threads}
                floating={comments.floating}
                onClose={comments.closeFloating}
                onCreated={(thread) => {
                  comments.closeFloating(true);
                  comments.setActiveThread(thread);
                }}
              />
            ) : null}
          </div>
        </div>
        <NoteSidePanel
          id={id}
          tab={panel.panelTab}
          open={panel.showPanel}
          over={panel.panelOver}
          width={panel.panelWidth}
          onWidth={panel.setPanelWidth}
          columnsRef={columnsRef}
          tabFocus={panel.tabFocus}
          onOpenTab={panel.openTab}
          onToggleTab={panel.togglePanel}
          onClose={panel.closePanel}
          replica={replica}
          editor={ready ? editor : null}
          folder={trail}
          stats={stats}
          addingTag={tagsPinned ? panelAddingTag : addingTag}
          onAddingTag={tagsPinned ? setPanelAddingTag : setAddingTag}
          threads={comments.threads}
          activeThread={comments.activeThread}
          onActiveThread={comments.onActiveThread}
          noteDraft={comments.noteDraft}
          onNoteDraftDone={() => comments.setNoteDraft(false)}
          floatingThread={comments.floating?.kind === 'thread' ? comments.floating.id : null}
        />
      </div>
      {phone ? null : (
        <StatusBar noteId={id} note={shownNote} replica={replica} folder={trail} stats={stats} />
      )}
      {phone && ready && !unsupported && !showSource ? <PhoneFormatBar /> : null}
    </article>
  );
}
