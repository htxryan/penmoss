/**
 * A plugin item's columns (PEN-296 T3): its viewer, and the note's side panel beside it with the
 * same tabs a note has (Metadata, Comments, History, Local Graph) and then its plugin's panels,
 * each a frame of the plugin's. The panel opens, closes and remembers itself as a note's does.
 */
import type { RegisteredPlugin } from '@penmoss/plugins';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useCommand } from '../commands/hooks';
import { useLayoutPart } from '../analytics/layout';
import type { OpenNote } from '../notes/open-note';
import { isNoteThread } from '@penmoss/model/comments';
import type { PageChatStatus } from '@penmoss/plugins/frame';
import { reply, useThreads } from '../notes/comments';
import { deviceAuthor } from '../notes/comment-author';
import { useAgentSent } from '../notes/use-agent-sent';
import { showToast } from '../toasts/toasts';
import { record } from '../analytics/record';
import { NoteStats } from '../notes/note-stats';
import type { NotePanelTab, SidePanelTab } from '../notes/NoteActions';
import { NoteSidePanel, type ExtraPanelTab } from '../notes/NoteSidePanel';
import { useNotePanelInTab } from '../notes/panel-in-tab';
import { PANEL_TABS, panelTabPref } from '../notes/panel-tabs';
import { usePaneWidth } from '../notes/panel-mode';
import { usePaneSize } from '../shell/pane-widths';
import { useNoteFolders } from '../workspace/tree';
import type { CommentsDraft } from '../notes/CommentsPanel';
import { PluginFrame } from './frame/PluginFrame';
import { PageChat } from './PageChat';

/** A plugin item has no text, so no footnotes (PEN-362): the note's other tabs. */
const ITEM_TABS: readonly NotePanelTab[] = PANEL_TABS.map((entry) => entry.tab).filter(
  (tab) => tab !== 'footnotes',
);

/** What the item's frames ask of the panel: open a tab, write a comment, show a thread. */
export interface ItemPanelControl {
  /** Opens Comments, writing a thread on the item (true) or on part of it (PEN-297 T8). */
  readonly openComments: (draft: CommentsDraft) => void;
  readonly revealThread: (thread: string) => void;
  /** Calls back when a thread is picked in Comments to be shown (its lines, its element). */
  readonly onShowThread: (listener: (thread: string) => void) => () => void;
  /** Page Chat session status for `penmoss.chat.status()` (PEN-342 T4). */
  readonly chatStatus: () => PageChatStatus;
  /** Appends to active connected Page Chat, or opens Chat pre-filled if none (PEN-342 T4). */
  readonly sendToChat: (message: string) => Promise<{ readonly sent: boolean }>;
}

export function ItemColumns({
  id,
  kind,
  title,
  open,
  plugin,
  children,
  noun,
  controlRef,
  chat = false,
}: {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly open: OpenNote;
  readonly plugin: RegisteredPlugin | null;
  readonly children: ReactNode;
  /** What the item is, for the Comments tab's words (“page”). */
  readonly noun?: string;
  /** Filled in for the viewer's comment calls. */
  readonly controlRef?: { current: ItemPanelControl | null };
  /** A page's Chat tab with a Claude Code session (PEN-333). */
  readonly chat?: boolean;
}) {
  const columnsRef = useRef<HTMLDivElement>(null);
  const [panelWidth, setPanelWidth] = usePaneSize('panel');
  const pane = usePaneWidth(columnsRef, panelWidth);
  const inTab = useNotePanelInTab(id, pane.wide);
  const { panelMode, setPanelMode } = inTab;
  const [tab, setTab] = useState<SidePanelTab>(
    ITEM_TABS.includes(inTab.panelTab) ? inTab.panelTab : 'info',
  );
  const [tabFocus, setTabFocus] = useState(0);
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<CommentsDraft>(false);
  const [showers] = useState(() => new Set<(thread: string) => void>());
  const [addingTag, setAddingTag] = useState(false);
  const [stats] = useState(() => new NoteStats());
  const threads = useThreads(open.replica);
  const [chatDraft, setChatDraft] = useState<string | null>(null);
  const agentSent = useAgentSent(id);
  const threadsRef = useRef(threads);
  useLayoutEffect(() => {
    threadsRef.current = threads;
  });
  const folder = useNoteFolders(id);
  const showPanel = panelMode === 'open';
  useLayoutPart('panel', panelMode);
  // Only the item's own plugin's panels, for its kind: a panel's frame gets this item, so no
  // other plugin's may (PEN-296 T3).
  const chatTab: ExtraPanelTab[] = chat
    ? [
        {
          tab: 'panel:chat',
          label: 'Chat',
          icon: 'chat',
          event: 'page.chat.open',
          render: () => (
            <PageChat
              id={id}
              open={open}
              threads={threads}
              draftMessage={chatDraft}
              onDraftUsed={() => setChatDraft(null)}
            />
          ),
        },
      ]
    : [];
  const pluginPanels: ExtraPanelTab[] =
    plugin?.status === 'on'
      ? plugin.manifest.panels
          .filter((panel) => !panel.when || kind === `${plugin.id}/${panel.when.slice(5)}`)
          .map((panel) => ({
            tab: `panel:${plugin.id}/${panel.id}`,
            label: panel.title,
            icon: 'plugin',
            render: () => (
              <PluginFrame
                plugin={plugin}
                entry={panel.view}
                item={{ id, kind, title, doc: open.replica.doc }}
                title={panel.title}
                {...(controlRef ? { panel: controlRef } : {})}
                testId="plugin-panel-frame"
              />
            ),
          }))
      : [];

  const panels = [...chatTab, ...pluginPanels];
  const openTab = (next: SidePanelTab) => {
    setTab(next);
    if (!next.startsWith('panel:')) {
      inTab.setPanelTab(next as Exclude<SidePanelTab, `panel:${string}`>);
      panelTabPref.write(next as Exclude<SidePanelTab, `panel:${string}`>);
    }
    if (!showPanel) setPanelMode('open');
  };
  const toggleTab = (next: SidePanelTab) => {
    if (showPanel && tab === next) {
      setPanelMode('closed');
      return;
    }
    openTab(next);
    setTabFocus((count) => count + 1);
  };
  const toggleRef = useRef(toggleTab);
  const openRef = useRef(openTab);
  useLayoutEffect(() => {
    toggleRef.current = toggleTab;
    openRef.current = openTab;
  });
  useCommand('note.togglePanel', () => {
    if (showPanel) setPanelMode('closed');
    else openRef.current(tab);
  });
  useCommand('note.backlinks', () => toggleRef.current('info'));
  useCommand('note.comments', () => toggleRef.current('comments'));
  useCommand('note.history', () => toggleRef.current('history'));
  useCommand('note.localGraph', () => toggleRef.current('graph'));
  useCommand('note.addNoteComment', () => {
    setNoteDraft(true);
    openRef.current('comments');
  });
  useLayoutEffect(() => {
    if (!controlRef) return;
    controlRef.current = {
      openComments: (draft) => {
        if (draft) setNoteDraft(draft);
        openRef.current('comments');
      },
      revealThread: (thread) => {
        setActiveThread(thread);
        openRef.current('comments');
      },
      onShowThread: (listener) => {
        showers.add(listener);
        return () => showers.delete(listener);
      },
      chatStatus: () => {
        const active = threadsRef.current
          .filter(({ thread }) => thread.status === 'open' && thread.target && isNoteThread(thread))
          .reduce<(typeof threadsRef.current)[number] | null>(
            (newest, each) =>
              !newest || each.thread.created > newest.thread.created ? each : newest,
            null,
          );
        return active?.thread.target
          ? { connected: true, targetLabel: active.thread.target.label }
          : { connected: false };
      },
      sendToChat: (message) => {
        record('click', 'page.chat.page-send');
        const active = threadsRef.current
          .filter(({ thread }) => thread.status === 'open' && thread.target && isNoteThread(thread))
          .reduce<(typeof threadsRef.current)[number] | null>(
            (newest, each) =>
              !newest || each.thread.created > newest.thread.created ? each : newest,
            null,
          );
        if (active) {
          if (reply(open.replica, active.thread.id, message, deviceAuthor())) {
            agentSent(active.thread.id);
          }
          showToast({ text: 'Sent to Chat', tone: 'done' });
          return Promise.resolve({ sent: true });
        }
        setChatDraft(message);
        openRef.current('panel:chat');
        return Promise.resolve({ sent: false });
      },
    };
    return () => {
      controlRef.current = null;
    };
  }, [agentSent, controlRef, open.replica, showers]);
  const shownTab = showPanel ? tab : null;
  return (
    <div
      ref={columnsRef}
      className="note-columns plugin-item-columns"
      data-panel={showPanel ? 'open' : 'closed'}
      data-over={showPanel && !pane.wide ? '' : undefined}
      data-tab={shownTab ?? undefined}
      style={{ '--pm-panel-width': `${panelWidth}rem` } as CSSProperties}
    >
      {children}
      <NoteSidePanel<SidePanelTab>
        id={id}
        tab={tab}
        open={showPanel}
        over={showPanel && !pane.wide}
        width={panelWidth}
        onWidth={setPanelWidth}
        columnsRef={columnsRef}
        tabFocus={tabFocus}
        onOpenTab={openTab}
        onToggleTab={toggleTab}
        onClose={() => setPanelMode('closed')}
        replica={open.replica}
        folder={folder}
        stats={stats}
        addingTag={addingTag}
        onAddingTag={setAddingTag}
        threads={threads}
        activeThread={activeThread}
        onActiveThread={(thread, reveal) => {
          setActiveThread(thread);
          // Its quote was chosen: the viewer shows its lines or element (PEN-297 T8).
          if (thread && reveal) for (const show of showers) show(thread);
        }}
        noteDraft={noteDraft}
        onNoteDraftDone={() => setNoteDraft(false)}
        {...(noun ? { noun } : {})}
        floatingThread={null}
        extraTabs={panels}
        only={ITEM_TABS}
      />
    </div>
  );
}
