/**
 * A plugin item's columns (PEN-296 T3): its viewer, and the note's side panel beside it with the
 * same tabs a note has (Metadata, Backlinks, Comments, History, Local Graph) and then its plugin's
 * panels, each a frame of the plugin's. Uses the unified `useSidePanel` hook (A1980) so sizing,
 * commands, and gone comment deliveries stay in step with Notes and Bases.
 */
import type { RegisteredPlugin } from '@penmoss/plugins';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { record } from '../../analytics';
import {
  type CommentsDraft,
  deviceAuthor,
  type ExtraPanelTab,
  type NotePanelTab,
  NoteSidePanel,
  NoteStats,
  type OpenNote,
  PANEL_TABS,
  reply,
  type SidePanelTab,
  useAgentSent,
  useSidePanel,
} from '../../notes';
import { isNoteThread } from '@penmoss/model/comments';
import type { PageChatStatus } from '@penmoss/plugins/frame';
import { showToast } from '../../toasts';
import { useNoteFolders } from '../../workspace';
import { PluginFrame } from '../frame/PluginFrame';
import { PageChat } from '../pages/PageChat';

/** A plugin item has no text, so no footnotes (PEN-362): the note's other tabs. */
let cachedItemTabs: readonly NotePanelTab[] | null = null;
const itemTabs = (): readonly NotePanelTab[] =>
  (cachedItemTabs ??= PANEL_TABS.map((entry) => entry.tab).filter((tab) => tab !== 'footnotes'));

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
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<CommentsDraft>(false);
  const [showers] = useState(() => new Set<(thread: string) => void>());
  const [addingTag, setAddingTag] = useState(false);
  const [stats] = useState(() => new NoteStats());
  const [chatDraft, setChatDraft] = useState<string | null>(null);
  const agentSent = useAgentSent(id);
  const folder = useNoteFolders(id);

  const panel = useSidePanel<SidePanelTab>({
    id,
    replica: open.replica,
    measureRef: columnsRef,
    allowedTabs: itemTabs(),
    allowExtraTabs: true,
    onAddNoteComment: () => setNoteDraft(true),
  });

  const threadsRef = useRef(panel.threads);
  const openTabRef = useRef(panel.openTab);
  useLayoutEffect(() => {
    threadsRef.current = panel.threads;
    openTabRef.current = panel.openTab;
  });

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
              threads={panel.threads}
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
          .filter((entry) => !entry.when || kind === `${plugin.id}/${entry.when.slice(5)}`)
          .map((entry) => ({
            tab: `panel:${plugin.id}/${entry.id}`,
            label: entry.title,
            icon: 'plugin',
            render: () => (
              <PluginFrame
                plugin={plugin}
                entry={entry.view}
                item={{ id, kind, title, doc: open.replica.doc }}
                title={entry.title}
                {...(controlRef ? { panel: controlRef } : {})}
                testId="plugin-panel-frame"
              />
            ),
          }))
      : [];
  const panels = [...chatTab, ...pluginPanels];

  useLayoutEffect(() => {
    if (!controlRef) return;
    controlRef.current = {
      openComments: (draft) => {
        if (draft) setNoteDraft(draft);
        openTabRef.current('comments');
      },
      revealThread: (thread) => {
        setActiveThread(thread);
        openTabRef.current('comments');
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
        openTabRef.current('panel:chat');
        return Promise.resolve({ sent: false });
      },
    };
    return () => {
      controlRef.current = null;
    };
  }, [agentSent, controlRef, open.replica, showers]);

  return (
    <div
      ref={columnsRef}
      className="note-columns plugin-item-columns"
      data-panel={panel.showPanel ? 'open' : 'closed'}
      data-over={panel.panelOver ? '' : undefined}
      data-tab={panel.shownTab ?? undefined}
      style={{ '--pm-panel-width': `${panel.panelWidth}rem` } as CSSProperties}
    >
      {children}
      <NoteSidePanel<SidePanelTab>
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
        replica={open.replica}
        folder={folder}
        stats={stats}
        addingTag={addingTag}
        onAddingTag={setAddingTag}
        threads={panel.threads}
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
        only={itemTabs()}
      />
    </div>
  );
}
