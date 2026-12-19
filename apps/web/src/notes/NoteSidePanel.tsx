/**
 * A note's side panel (T51, A936; T53 item 9, A985): its four tabs (Metadata, Comments, History
 * and Local Graph) as vertical tabs down the note's right edge, the open one beside them (or over
 * the note's text in a narrow pane), and the edge that resizes it (A1122). The note view holds
 * which tab shows and whether the panel is open, since its commands and menus change them.
 */
import { BacklinksPanel } from './BacklinksPanel';
import { FootnotesPanel } from './FootnotesPanel';
import { ariaKeyShortcuts, withKeys } from '@penmoss/editor/keys';
import type { CollabEditor } from '@penmoss/editor';
import type { PlacedThread } from '@penmoss/model/comments';
import type { Yjs14Replica } from '@penmoss/model/yjs14';
import { Icon, type IconName } from '@penmoss/ui/icons';
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useKeys } from '../commands/hooks';
import { AboutVersions } from '../history/AboutVersions';
import { HistoryPanel } from '../history/HistoryPanel';
import { NOTE_MIN_REM, PANE_LIMITS } from '../shell/pane-widths';
import { PaneResizer } from '../shell/PaneResizer';
import { CommentsPanel, type CommentsDraft } from './CommentsPanel';
import type { NotePanelTab, SidePanelTab } from './NoteActions';
import { InfoPanel } from './NoteInfo';
import type { NoteStats } from './note-stats';
import { useFeatureOn } from '../plugins/features';
import { PANEL_TABS } from './panel-tabs';
import { DialogClose } from '../shell/DialogClose';

/** The Local Graph tab draws with d3-force: loaded the first time it shows (T51, as GraphPage). */
const NoteGraph = lazy(() =>
  import('../graph/NoteGraph').then((module) => ({ default: module.NoteGraph })),
);

/** A tab a plugin item's panel adds after the note's (PEN-296 T3): one of its plugin's panels. */
export interface ExtraPanelTab {
  readonly tab: `panel:${string}`;
  readonly label: string;
  readonly icon: IconName;
  readonly render: () => ReactNode;
  /** Its tracked id, when it isn't a plugin's panel (`plugin.panel.toggle`): a page's Chat. */
  readonly event?: string;
}

export function NoteSidePanel<T extends SidePanelTab = NotePanelTab>({
  id,
  tab: asked,
  open,
  over,
  width,
  onWidth,
  columnsRef,
  tabFocus,
  onOpenTab,
  onToggleTab,
  onClose,
  replica,
  editor = null,
  folder,
  stats,
  addingTag,
  onAddingTag,
  threads,
  activeThread,
  onActiveThread,
  noteDraft,
  onNoteDraftDone,
  noun,
  floatingThread,
  extraTabs = [],
  only,
  kind = 'note',
}: {
  id: string;
  /** The tabs shown, when not all of them: a base has Metadata, Comments and History (PEN-311). */
  only?: readonly NotePanelTab[];
  /** A base's Metadata is its details alone. */
  kind?: 'note' | 'base';
  /** The tab shown, or shown last while the panel is closed. */
  tab: T;
  open: boolean;
  /** The open panel lies over the note's text: a narrow pane has no room beside it. */
  over: boolean;
  /** The panel's width in rem, and its edge's drag (A1122). */
  width: number;
  onWidth: (rem: number) => void;
  /** The note's columns, which take the width as the edge is dragged. */
  columnsRef: RefObject<HTMLDivElement | null>;
  /**
   * Bumped when a command opened the panel (a key, the palette, a menu, a bar button): the tab it
   * shows then takes focus, so a screen reader names it (T51 review, A936).
   */
  tabFocus: number;
  /** Opens the panel on a tab. */
  onOpenTab: (tab: T) => void;
  /** A tab's icon: it opens its tab, or closes the panel while that tab shows. */
  onToggleTab: (tab: T) => void;
  onClose: () => void;
  replica: Yjs14Replica | null;
  /**
   * The note's editor while it shows: the Footnotes tab reads it (PEN-362), and the Links tab's
   * Outgoing Links (PEN-373).
   */
  editor?: CollabEditor | null;
  /** The folders the note is in, outermost first. */
  folder: readonly string[];
  stats: NoteStats;
  /** The Metadata tab's tag field. */
  addingTag: boolean;
  onAddingTag: (adding: boolean) => void;
  threads: readonly PlacedThread[];
  activeThread: string | null;
  /** A thread was picked in the Comments tab (`reveal`: scroll the note to its passage). */
  onActiveThread: (thread: string | null, reveal: boolean) => void;
  /** Add Note Comment: a thread on the note as a whole (or on part of an item) being written. */
  noteDraft: CommentsDraft;
  /** What it is: a note, or a plugin item's kind (“page”), for the Comments tab's words. */
  noun?: string;
  onNoteDraftDone: () => void;
  /** The thread floating over the note, if one does. */
  floatingThread: string | null;
  /** A plugin item's panels, after the note's tabs (PEN-296 T3). */
  extraTabs?: readonly ExtraPanelTab[];
}) {
  // Footnotes while its plugin is on in the note's notebook (PEN-389); a remembered Footnotes tab
  // shows Metadata meanwhile.
  const footnotesOn = useFeatureOn('footnotesTab');
  const tab = (asked === 'footnotes' && !footnotesOn ? 'info' : asked) as T;
  const shown = PANEL_TABS.filter(
    (entry) => (!only || only.includes(entry.tab)) && (entry.tab !== 'footnotes' || footnotesOn),
  );
  const infoKeys = useKeys('note.backlinks');
  const backlinkKeys = useKeys('note.backlinksPanel');
  const footnoteKeys = useKeys('note.footnotesPanel');
  const commentKeys = useKeys('note.comments');
  const historyKeys = useKeys('note.history');
  const graphKeys = useKeys('note.localGraph');
  const tabKeys: Record<NotePanelTab, readonly string[]> = {
    info: infoKeys,
    backlinks: backlinkKeys,
    footnotes: footnoteKeys,
    comments: commentKeys,
    history: historyKeys,
    graph: graphKeys,
  };
  /** The note's tabs (a base's few), then a plugin item's panels. */
  const tabs: ReadonlyArray<{
    readonly tab: T;
    readonly label: string;
    readonly icon: IconName;
    readonly command?: string;
    readonly event?: string;
  }> = [...shown, ...extraTabs] as unknown as ReadonlyArray<{
    readonly tab: T;
    readonly label: string;
    readonly icon: IconName;
    readonly command?: string;
    readonly event?: string;
  }>;
  const keysOf = (tab: SidePanelTab): readonly string[] =>
    tab.startsWith('panel:') ? [] : tabKeys[tab as NotePanelTab];
  const extra = extraTabs.find((entry) => entry.tab === tab);
  /** The strip of tab icons (vertical tabs, T53 item 9), for arrow keys between them. */
  const tabsRef = useRef<HTMLDivElement>(null);
  const openThreads = threads.filter((placed) => placed.thread.status === 'open').length;

  // After the render that shows it, and after a menu that ran the command gave focus back to
  // its own button: the tab's icon, so a screen reader names it.
  useEffect(() => {
    if (tabFocus === 0) return;
    tabsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, [tabFocus]);
  /** Puts focus on the strip: its tab's icon, else the first (a phone hides the strip while closed). */
  const focusStrip = () => {
    const strip = tabsRef.current;
    const target =
      strip?.querySelector<HTMLElement>(`[data-tab="${tab}"]`) ??
      strip?.querySelector<HTMLElement>('[role="tab"]');
    target?.focus();
  };
  /**
   * Escape in the panel, when nothing inside took it (a field, a picker): the panel closes and
   * focus goes back to its tab's icon (T51 review, A936).
   */
  const onPanelKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onClose();
    focusStrip();
  };
  /**
   * ↑ and ↓, Home and End move between the tabs and open each (the ARIA tabs pattern). Escape on
   * a tab closes the open panel, as it does inside it: a click on a tab leaves focus there (T53
   * pass).
   */
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      if (!open || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      onClose();
      return;
    }
    const keys: Record<string, (at: number) => number> = {
      ArrowDown: (at) => (at + 1) % tabs.length,
      ArrowUp: (at) => (at - 1 + tabs.length) % tabs.length,
      Home: () => 0,
      End: () => tabs.length - 1,
    };
    const move = keys[event.key];
    if (!move) return;
    event.preventDefault();
    const focused = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"]')?.dataset[
      'tab'
    ];
    const at = tabs.findIndex((entry) => entry.tab === focused);
    const next = tabs[move(Math.max(at, 0))]!;
    onOpenTab(next.tab);
    tabsRef.current?.querySelector<HTMLElement>(`[data-tab="${next.tab}"]`)?.focus();
  };

  const tabLabel = tabs.find((entry) => entry.tab === tab)?.label;
  return (
    <>
      {open ? (
        // Named after the tab it shows, as the Info and Comments panels were (T41, T48); beside
        // the strip, or over the note's text in a narrow pane.
        <aside
          className="note-side"
          id={`note-side-${id}`}
          aria-label={tabLabel}
          onKeyDown={onPanelKeyDown}
        >
          {/* Its name and Close; on a phone the panel covers the note, the strip beside it. */}
          <div className="note-side-head">
            <h2>{tabLabel}</h2>
            {/* History's ⓘ: how versions are made (Ryan's review of #192, finding 13). */}
            {tab === 'history' ? <AboutVersions /> : null}
            <DialogClose
              label="Close Panel"
              event="note.panel.close"
              onClose={onClose}
              testId="note-panel-close"
            />
          </div>
          <div
            className="note-tabpanel"
            role="tabpanel"
            id={`note-tabpanel-${id}`}
            aria-labelledby={`note-tab-${id}-${tab}`}
            data-tab={tab}
          >
            {extra ? (
              extra.render()
            ) : tab === 'info' ? (
              <InfoPanel
                kind={kind}
                noteId={id}
                replica={replica}
                folder={folder}
                stats={stats}
                addingTag={addingTag}
                onAddingTag={onAddingTag}
              />
            ) : tab === 'backlinks' ? (
              <BacklinksPanel noteId={id} editor={editor?.editor ?? null} />
            ) : tab === 'footnotes' ? (
              <FootnotesPanel editor={editor} />
            ) : tab === 'comments' ? (
              <CommentsPanel
                noteId={id}
                replica={replica}
                threads={threads}
                active={activeThread}
                onActive={onActiveThread}
                noteDraft={noteDraft}
                onNoteDraftDone={onNoteDraftDone}
                floating={floatingThread}
                {...(noun ? { noun } : {})}
              />
            ) : tab === 'history' ? (
              <HistoryPanel noteId={id} />
            ) : (
              <Suspense
                fallback={
                  <p className="muted note-graph-loading" role="status">
                    Loading the graph…
                  </p>
                }
              >
                <NoteGraph noteId={id} />
              </Suspense>
            )}
          </div>
        </aside>
      ) : null}
      {open && !over ? (
        <PaneResizer
          kind="panel"
          label="Panel Width"
          width={width}
          edge="start"
          room={() => {
            const main = columnsRef.current?.closest<HTMLElement>('.note-main');
            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            // As wide as leaves the note its room beside it, so a drag never moves it over the text.
            return main ? main.offsetWidth / rem - NOTE_MIN_REM : PANE_LIMITS.panel.max;
          }}
          preview={(rem) => columnsRef.current?.style.setProperty('--pm-panel-width', `${rem}rem`)}
          commit={onWidth}
          testId="panel-resizer"
        />
      ) : null}
      {/* The four tabs' icons down the note's right edge, as vertical tabs (T53 item 9): one
          opens its tab beside them, the open one closes it. */}
      <aside className="note-rail" aria-label="Note Panel" data-testid="note-rail">
        <div
          ref={tabsRef}
          className="note-rail-icons"
          role="tablist"
          aria-label="Note panel"
          aria-orientation="vertical"
          onKeyDown={onTabKeyDown}
        >
          {tabs.map((entry, index) => {
            const selected = open && tab === entry.tab;
            const keys = keysOf(entry.tab);
            return (
              <button
                key={entry.tab}
                type="button"
                role="tab"
                className="icon-btn note-rail-btn"
                id={`note-tab-${id}-${entry.tab}`}
                aria-selected={selected}
                aria-controls={selected ? `note-tabpanel-${id}` : undefined}
                aria-label={
                  entry.tab === 'comments' && openThreads > 0
                    ? `Comments, ${openThreads} open`
                    : entry.label
                }
                aria-keyshortcuts={ariaKeyShortcuts(keys) || undefined}
                tabIndex={(open ? tab === entry.tab : index === 0) ? 0 : -1}
                data-tab={entry.tab}
                data-command={entry.command}
                data-ui={entry.command ? undefined : 'option'}
                data-event={entry.command ? undefined : (entry.event ?? 'plugin.panel.toggle')}
                data-tip={withKeys(selected ? `Close ${entry.label}` : entry.label, keys)}
                data-testid={`note-tab-${entry.tab}`}
                onClick={() => onToggleTab(entry.tab)}
              >
                <Icon name={entry.icon} size={18} />
                {entry.tab === 'comments' && openThreads > 0 ? (
                  <span className="note-tab-count" aria-hidden="true" data-testid="comments-count">
                    {openThreads}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </aside>
    </>
  );
}
