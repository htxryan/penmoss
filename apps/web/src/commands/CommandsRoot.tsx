import { buildTree } from '@penmoss/core/workspace';
import {
  JournalScope,
  NoteSourceScopeOr,
  SourceContext,
  SourceScopeOr,
  useEveryOpenNoteList,
  useGitNotebookCommands,
  useNoteSource,
  useSourcesState,
} from '../sources';
import { FeatureCommands, NewItemDialog, PluginActionCommands } from '../plugins';
import { openLightboxNow, setLightboxHooks } from '@penmoss/editor';
import { TrashedToast } from '../trash';
import { showToast } from '../toasts';
import { chooseTheme, resolveThemeSettings, toggleDarkMode } from '@penmoss/ui/theme';
import { WorkspaceError } from '@penmoss/model/workspace';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CaptureDialog } from '../capture';
import {
  captureWindow,
  FeedbackDialog,
  FeedbackToasts,
  openedFromLabel,
  openingFacts,
  useFeedback,
} from '../feedback';
import { NewBaseDialog } from '../bases';
import { EXTRACT_EVENT, extractTarget } from '@penmoss/editor';
import { ExtractDialog, MergeOverlay } from '../composer';
import { TemplateOverlay } from '../templates';
import { displayTitle, useNoteList, useNotes, useSymbolCommandTitles } from '../notes';
import { openedNotes, recentNotes } from '../sidebar';
import { NoScrollRecording } from '../analytics';
import { desktop } from '@penmoss/host-api';
import { SearchOverlay, useSourcesSearch } from '../search';
import {
  REVEAL,
  hasTabs,
  navigate,
  notePath,
  openPath,
  settingsPath,
  useLocation,
  type SettingsSection,
} from '../router';
import { SettingsCommands } from '../settings';
import { ItemIconPicker } from '../icons';
import {
  folderChoices,
  FolderPicker,
  folderTreeOf,
  ImportObsidianDialog,
  moveSummary,
  planMoveTo,
  useFolderTree,
  useWorkspace,
} from '../workspace';
import { ThemePicker, useThemeController } from '../theme';
import { settingsBindings } from './bindings';
import { CommandCenter, memoryBindings } from './center';
import { Cheatsheet } from './Cheatsheet';
import { revealNote } from '../shell';
import { COMMANDS } from './definitions';
import { CommandsContext, useCommand, useCommands } from './hooks';
import {
  getOverlayReturnFocus,
  openOverlay,
  setOverlayReturnFocus,
  takeOverlayClose,
  updateOverlay,
  useOverlay,
} from './overlays';
import { Palette } from './Palette';
import type { TabIntent } from './tab-intent';
import { RecentSwitcher } from './RecentSwitcher';

/**
 * The command registry for the app (T20): bindings from the Journal notebook's settings (A827),
 * and the keyboard dispatcher on the window (capture phase, ahead of the editor's own keymaps).
 */
export function CommandsProvider({ children }: { children: ReactNode }) {
  const workspace = useWorkspace();
  const center = useMemo(
    () =>
      new CommandCenter(
        COMMANDS,
        settingsBindings({
          settings: () => workspace.settings(),
          setSetting: (key, value) => workspace.setSetting(key, value),
          subscribe: (listener) => workspace.subscribe(listener),
        }),
      ),
    [workspace],
  );
  // In the commit, before the first paint (A697): a shortcut pressed as soon as its button
  // shows must find the dispatcher listening. As a passive effect it attached after the paint,
  // and Alt+N pressed at the Mac app's launch then made no note (2 launches in 40).
  useLayoutEffect(() => {
    center.start();
    window.addEventListener('keydown', center.handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', center.handleKeyDown, true);
      center.dispose();
    };
  }, [center]);
  return (
    <CommandsContext.Provider value={center}>
      <LightboxHost center={center} />
      {children}
    </CommandsContext.Provider>
  );
}

/**
 * A registry of its own for a Settings preview (A1564): the real sidebar or note drawn there
 * registers its commands (the calendar's, the tree's, the note's) here, where no key, menu or
 * palette reaches them, so they never stand in for the app's. Its keys are the app's, so the
 * preview's buttons name the same shortcuts.
 */
export function PreviewCommands({ children }: { children: ReactNode }) {
  // The settings around it (the Primary Notebook's); none in a view drawn alone: the defaults.
  const workspace = useContext(SourceContext)?.workspace ?? null;
  const center = useMemo(
    () =>
      new CommandCenter(
        COMMANDS,
        workspace
          ? settingsBindings({
              settings: () => workspace.settings(),
              // A preview changes nothing.
              setSetting: () => undefined,
              subscribe: (listener) => workspace.subscribe(listener),
            })
          : memoryBindings(),
      ),
    [workspace],
  );
  useLayoutEffect(() => {
    center.start();
    return () => center.dispose();
  }, [center]);
  // A preview's scrolling is not the person's: it records nothing (PEN-175).
  return (
    <CommandsContext.Provider value={center}>
      <NoScrollRecording>{children}</NoScrollRecording>
    </CommandsContext.Provider>
  );
}

/**
 * The image lightbox is modal to the app (T51 review, A948): while it is open the keyboard
 * shortcuts wait (⌘K, ⌘[ and the rest acted behind it, and its focus trap then fought the
 * palette for focus), and a change of page closes it rather than leaving it over another page.
 */
function LightboxHost({ center }: { center: CommandCenter }) {
  useEffect(() => setLightboxHooks({ onOpen: () => center.suspend() }), [center]);
  const location = useLocation();
  useEffect(() => {
    openLightboxNow()?.close();
  }, [location]);
  return null;
}

/** How long "Moved to …" shows. */
const MOVED_MS = 3000;

const RECENT_LIMIT = 9;

/**
 * The palette, quick open, the recent-notes switcher and the cheat sheet,
 * with the app-level commands that open them and the settings pages.
 */
export function CommandOverlays({ currentNoteId }: { currentNoteId: string | null }) {
  const commands = useCommands();
  const notes = useNotes();
  const workspace = useWorkspace();
  const theme = useThemeController();
  // The switchers and quick open cover every source this window shows (A862).
  const openList = useEveryOpenNoteList();
  // One search across every notebook (T50, A826): each one's own index on this device.
  const sourcesState = useSourcesState();
  // The theme and the other settings are the app's own (the Journal notebook's, A827), whatever
  // source the open note is in.
  const settingsWorkspace = sourcesState.journal.workspace;
  // "Toggle Symbol ★": the symbol commands are titled by the person's glyphs (A940).
  useSymbolCommandTitles(commands, settingsWorkspace);
  const search = useSourcesSearch(sourcesState);
  const overlay = useOverlay();
  /** The switcher's notes, fixed while it is open (the list re-sorts as notes change). */
  const [recent, setRecent] = useState<ReturnType<typeof recentNotes>>([]);
  /** What the last "Move to folder…" did, shown for a moment (T39); `ok` when it moved. */
  // In the window's toast stack (PEN-63): a check when it moved, a warning when it did not.
  const setMoved = (moved: { readonly text: string; readonly ok: boolean }) =>
    showToast({
      text: moved.text,
      tone: moved.ok ? 'done' : 'error',
      testId: 'move-status',
      ms: MOVED_MS,
    });

  const mru = () => recentNotes(openList, openedNotes.read(), currentNoteId, RECENT_LIMIT);

  const open = openOverlay;

  /** Focus back where it was; if that has gone (a menu, the phone's note sheet), the note. */
  const close = (restore = true) => {
    const target = takeOverlayClose();
    if (!restore) return;
    if (target?.isConnected) target.focus();
    else if (commands.editor) commands.editor.editor.view.focus();
    else commands.run('note.focusTitle');
  };

  const openNote = (id: string, where?: TabIntent) => {
    close(false);
    // ⌘↩ and ⇧⌘↩ (PEN-140, A1498): a new tab behind this one, or in front.
    if (where && hasTabs()) {
      if (where === 'foreground') notes.requestBodyFocus(id);
      openPath(notePath(id), where);
      return;
    }
    // A note open in a tab already: that tab (A1581).
    notes.requestBodyFocus(id);
    openPath(notePath(id), 'current', REVEAL);
  };

  /**
   * New Tab's picker closing with the tabs on screen as they were (Escape, a click outside, ⌘↩):
   * focus goes back where it was, and from + to the tab on screen (A1594).
   */
  const leaveNewTab = () => {
    if (getOverlayReturnFocus()?.dataset['testid'] === 'tab-new') {
      const tab = document.querySelector<HTMLElement>(
        '.tab-strip [role="tab"][aria-selected="true"]',
      );
      if (tab) setOverlayReturnFocus(tab);
    }
    close();
  };

  /**
   * A note picked in New Tab's picker (A1594): a new tab in front, or behind with ⌘↩. A note open
   * in a tab already gets no second one, as in the sidebar (A1574) and Search (A1581): a pick goes
   * to its tab, and ⌘↩ points that tab out.
   */
  const openInNewTab = (id: string, where: TabIntent = 'foreground') => {
    if (where === 'background') {
      leaveNewTab();
    } else {
      close(false);
      notes.requestBodyFocus(id);
    }
    openPath(notePath(id), where, REVEAL);
  };

  useCommand('app.palette', () => {
    if (overlay?.kind === 'palette' && overlay.mode === 'all') close();
    else open({ kind: 'palette', mode: 'all' });
  });
  // New Tab's picker (A1594): a note, or New Note, in a new tab; Esc leaves the tabs as they were.
  useCommand('app.newTabPicker', () => {
    if (overlay?.kind === 'palette' && overlay.mode === 'newTab') close();
    else open({ kind: 'palette', mode: 'newTab' });
  });
  useCommand('app.quickOpen', () => {
    if (overlay?.kind === 'palette' && overlay.mode === 'notes') close();
    else open({ kind: 'palette', mode: 'notes' });
  });
  useCommand('app.recent', ({ event }) => {
    if (overlay?.kind === 'recent') {
      const count = Math.max(1, recent.length);
      const step = event?.shiftKey ? -1 : 1;
      updateOverlay({ ...overlay, index: (overlay.index + step + count) % count });
      return;
    }
    const notesNow = mru();
    setRecent(notesNow);
    const start = notesNow.length > 1 && notesNow[0]?.id === currentNoteId ? 1 : 0;
    open({
      kind: 'recent',
      index: start,
      held: Boolean(event && (event.metaKey || event.ctrlKey)),
    });
  });
  useCommand('app.search', () => {
    if (overlay?.kind === 'search') close();
    else open({ kind: 'search' });
  });
  useCommand('app.cheatsheet', () => {
    if (overlay?.kind === 'cheatsheet') close();
    else open({ kind: 'cheatsheet' });
  });
  useCommand('app.capture', () => {
    if (overlay?.kind === 'capture') close();
    else open({ kind: 'capture' });
  });
  useCommand('app.importObsidian', () => {
    if (overlay?.kind !== 'importObsidian') open({ kind: 'importObsidian' });
  });
  useCommand('app.settings', () => navigate('/settings'));
  useCommand('app.trash', () => {
    if (overlay) close(false);
    navigate('/trash');
  });
  useCommand('app.tags', () => {
    if (overlay) close(false);
    navigate('/tags');
  });
  useCommand('app.properties', () => {
    if (overlay) close(false);
    navigate('/properties');
  });
  useCommand('app.tasks', () => {
    if (overlay) close(false);
    navigate('/tasks');
  });
  useGitNotebookCommands(currentNoteId, (text, ok) => setMoved({ text, ok }));
  useCommand('theme.switch', () => {
    if (overlay?.kind === 'themes') close();
    else open({ kind: 'themes' });
  });
  useCommand('theme.toggleDark', () => toggleDarkMode(settingsWorkspace, theme.getState().variant));
  useCommand('app.home', () => navigate('/'));
  /** A Settings section's command: the section, and Updates checks for one too (A1196). */
  const openSection = (section: SettingsSection) => {
    if (overlay) close(false);
    navigate(settingsPath(section));
    if (section === 'updates')
      void desktop()
        ?.updates?.check()
        .catch(() => null);
  };
  // T39. The open note, to the end of a folder chosen from a list: the keyboard's and the
  // phone's way to do what dragging in the tree does.
  useCommand(
    'note.move',
    () => {
      if (overlay?.kind === 'move') close();
      else if (currentNoteId) open({ kind: 'move', noteIds: [currentNoteId] });
    },
    () => currentNoteId !== null,
  );
  // T49 (A797): the context is read, and the Mac window captured, before the form is drawn.
  const feedback = useFeedback();
  useEffect(() => feedback?.presence.show(currentNoteId), [feedback, currentNoteId]);
  // A git notebook's note (A889): the context names it by kind only, and no window is captured.
  const currentSource = useNoteSource(currentNoteId ?? '');
  const gitNote = currentNoteId !== null && currentSource !== null;
  const opening = useRef(false);
  useCommand(
    'app.sendFeedback',
    ({ source }) => {
      if (!feedback || opening.current || overlay?.kind === 'feedback') return;
      const facts = openingFacts({
        notes,
        workspace,
        theme,
        feedback,
        editorDoc: currentNoteId ? (commands.editor?.editor.state.doc ?? null) : null,
        openedFrom: openedFromLabel(source),
        gitNote,
        gitNames: sourcesState.all.flatMap((each) => [
          each.name,
          ...each.notes.list().map((entry) => entry.title),
          ...each.workspace.getState().snapshot.folders.map((folder) => folder.name),
        ]),
      });
      opening.current = true;
      void (gitNote ? Promise.resolve(null) : captureWindow())
        .then((capture) => openOverlay({ kind: 'feedback', snapshot: { facts, capture } }))
        .finally(() => {
          opening.current = false;
        });
    },
    () => feedback !== null,
  );
  // Insert Template… at the open note's caret; Extract and Merge on the open note (PEN-363,
  // PEN-373). Only while a note's editor is open (not a base or a page).
  const editing = () => currentNoteId !== null && commands.editor !== null;
  useCommand(
    'note.insertTemplate',
    () => {
      if (currentNoteId)
        openOverlay({ kind: 'template', ask: { mode: 'insert', noteId: currentNoteId } });
    },
    editing,
  );
  useCommand(
    'note.extract',
    () => {
      if (!currentNoteId || !commands.editor) return;
      if (!extractTarget(commands.editor.editor.state)) {
        showToast({
          text: 'Select some text, or put the caret under a heading, to extract it.',
          tone: 'error',
          testId: 'extract-nothing',
        });
        return;
      }
      open({ kind: 'extract', noteId: currentNoteId });
    },
    editing,
  );
  // The selection toolbar's Extract to New Note… asks from the editor (PEN-373).
  useEffect(() => {
    const extract = () => commands.run('note.extract', { source: 'button' });
    document.addEventListener(EXTRACT_EVENT, extract);
    return () => document.removeEventListener(EXTRACT_EVENT, extract);
  }, [commands]);
  useCommand(
    'note.merge',
    () => {
      if (currentNoteId) open({ kind: 'merge', noteId: currentNoteId });
    },
    editing,
  );

  return (
    <>
      <SettingsCommands open={openSection} />
      <PluginActionCommands />
      <FeatureCommands />
      <ItemIconPicker />
      <TrashedToast />
      <FeedbackToasts />
      {renderOverlay()}
    </>
  );

  function renderOverlay() {
    if (!overlay) return null;
    switch (overlay.kind) {
      case 'palette':
        return (
          // Keyed by mode: Quick open run from the palette mounts a fresh
          // one, so it starts empty and takes focus (not the editor behind).
          <Palette
            key={overlay.mode}
            mode={overlay.mode}
            notes={recentNotes(openList, openedNotes.read(), null, openList.length)}
            onClose={() => (overlay.mode === 'newTab' ? leaveNewTab() : close())}
            onOpenNote={overlay.mode === 'newTab' ? openInNewTab : openNote}
            onRunCommand={(id) => {
              // New Tab's New Note: the note in a new tab, which takes focus (A1594).
              if (overlay.mode === 'newTab') {
                close(false);
                commands.run(id, { source: 'palette', newTab: 'foreground' });
                return;
              }
              close();
              commands.run(id, { source: 'palette' });
            }}
          />
        );
      case 'recent':
        return (
          <RecentSwitcher
            notes={recent}
            currentId={currentNoteId}
            index={overlay.index}
            held={overlay.held}
            combo={commands.keysOf('app.recent')[0]}
            onIndexChange={(index) => updateOverlay({ ...overlay, index })}
            onChoose={openNote}
            onClose={() => close()}
          />
        );
      case 'search':
        return (
          <SearchOverlay
            // Another tag chosen while Search is open starts it again on that tag.
            key={overlay.tag ? JSON.stringify(overlay.tag) : ''}
            service={search}
            initial={overlay.tag ?? null}
            onOpenNote={(id, heading, where) => {
              close(false);
              const path = heading
                ? `${notePath(id)}?heading=${encodeURIComponent(heading)}`
                : notePath(id);
              // ⌘↩ and ⇧⌘↩ (PEN-140, A1498): a new tab behind this one, or in front.
              if (where && hasTabs()) {
                if (where === 'foreground') notes.requestBodyFocus(id);
                openPath(path, where);
                return;
              }
              // A note open in a tab already: that tab (A1581).
              notes.requestBodyFocus(id);
              openPath(path, 'current', REVEAL);
            }}
            onClose={() => close()}
          />
        );
      case 'themes':
        return (
          <ThemePicker
            themes={resolveThemeSettings(settingsWorkspace.settings()).all}
            currentId={theme.getState().theme.id}
            onChoose={(id) => {
              close();
              chooseTheme(settingsWorkspace, id);
            }}
            onClose={() => close()}
          />
        );
      case 'capture':
        return (
          // Captures go to the Journal notebook (A827).
          <JournalScope>
            <CaptureDialog onClose={(restore) => close(restore)} />
          </JournalScope>
        );
      case 'importObsidian':
        return (
          <ImportObsidianDialog
            notebookId={currentSource?.id ?? null}
            onClose={(restore) => close(restore)}
            onShow={(id) => {
              openNote(id);
              revealNote(id);
            }}
          />
        );
      case 'feedback':
        return <FeedbackDialog snapshot={overlay.snapshot} onClose={(restore) => close(restore)} />;
      case 'newBase':
        return (
          <SourceScopeOr source={overlay.ask.source}>
            <NewBaseDialog folderId={overlay.ask.folderId} onClose={(restore) => close(restore)} />
          </SourceScopeOr>
        );
      case 'newItem':
        return (
          <SourceScopeOr source={overlay.ask.source}>
            <NewItemDialog
              folderId={overlay.ask.folderId}
              pluginId={overlay.ask.pluginId}
              kind={overlay.ask.kind}
              onClose={(restore) => close(restore)}
            />
          </SourceScopeOr>
        );
      case 'template':
        return overlay.ask.mode === 'new' ? (
          <SourceScopeOr source={overlay.ask.source}>
            <TemplateOverlay ask={overlay.ask} onClose={(restore) => close(restore)} />
          </SourceScopeOr>
        ) : (
          <NoteSourceScopeOr noteId={overlay.ask.noteId}>
            <TemplateOverlay ask={overlay.ask} onClose={(restore) => close(restore)} />
          </NoteSourceScopeOr>
        );
      case 'extract':
        return (
          <NoteSourceScopeOr noteId={overlay.noteId}>
            <ExtractDialog noteId={overlay.noteId} onClose={(restore) => close(restore)} />
          </NoteSourceScopeOr>
        );
      case 'merge':
        return (
          <NoteSourceScopeOr noteId={overlay.noteId}>
            <MergeOverlay noteId={overlay.noteId} onClose={(restore) => close(restore)} />
          </NoteSourceScopeOr>
        );
      case 'move':
        // In the notes' own source (A826): a tree's selection may be another section's.
        return (
          <NoteSourceScopeOr noteId={overlay.noteIds[0] ?? null}>
            <MoveOverlay
              noteIds={overlay.noteIds}
              onClose={() => close()}
              onMoved={(summary) => setMoved(summary)}
            />
          </NoteSourceScopeOr>
        );
      case 'cheatsheet':
        return (
          <Cheatsheet
            onClose={() => close()}
            onCustomise={() => {
              close(false);
              commands.run('app.shortcuts', { source: 'button' });
            }}
          />
        );
    }
  }
}

/** "Move to folder…" (T39, A570): the picker, and the moves, in the notes' source. */
function MoveOverlay({
  noteIds,
  onClose,
  onMoved,
}: {
  noteIds: readonly string[];
  onClose: () => void;
  onMoved: (summary: ReturnType<typeof moveSummary>) => void;
}) {
  const workspace = useWorkspace();
  const list = useNoteList();
  /** The folder tree, built only while the folder picker is open (not on every edit). */
  const tree = useFolderTree(true)?.tree ?? null;
  const close = onClose;
  const setMoved = onMoved;
  /** Moves every note to the end of one folder, in order; says what happened. */
  const moveNotes = (
    tree: ReturnType<typeof buildTree>,
    noteIds: readonly string[],
    folderId: string | null,
  ) => {
    close();
    const where = folderChoices(tree).find((choice) => choice.id === folderId)?.path ?? 'Top level';
    let moved = 0;
    let refused = 0;
    let problem: string | null = null;
    for (const noteId of noteIds) {
      // Each move from the tree as the last one left it, so they keep their order.
      const plan = planMoveTo(
        folderTreeOf(workspace.getState().snapshot, list).tree,
        noteId,
        folderId,
      );
      if (plan.type === 'refused') {
        problem = plan.reason;
        refused++;
        continue;
      }
      if (plan.type === 'noop') continue;
      try {
        workspace.apply(plan);
        moved++;
      } catch (error) {
        if (!(error instanceof WorkspaceError)) throw error;
        problem = `${error.message}.`;
        refused++;
      }
    }
    setMoved(moveSummary({ asked: noteIds.length, moved, refused, problem, where }));
  };

  if (!tree) return null;
  const folderOf = (noteId: string) =>
    [...tree.byId.values()].find((folder) => folder.notes.some((note) => note.id === noteId))?.id ??
    null;
  const places = new Set(noteIds.map(folderOf));
  const titles = noteIds.map((noteId) =>
    displayTitle(list.find((note) => note.id === noteId)?.title ?? ''),
  );
  return (
    <FolderPicker
      title={titles.length === 1 ? titles[0]! : `${titles.length} notes`}
      count={titles.length}
      choices={folderChoices(tree)}
      // Several notes in different folders: none of them is "here".
      currentId={places.size === 1 ? [...places][0]! : undefined}
      onChoose={(folderId) => moveNotes(tree, noteIds, folderId)}
      onClose={() => close()}
    />
  );
}
