/**
 * A base's side panel (PEN-311 item 11): the note panel's Metadata, Comments and History, beside
 * the base as beside a note, with the same strip of tabs, width, memory and commands. A base's
 * threads are on the base as a whole, and an agent reads and answers them as a note's.
 */
import type { Yjs14Replica } from '@penmoss/model/yjs14';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useLayoutPart } from '../analytics/layout';
import { useCommand } from '../commands/hooks';
import { useGoneDeliveries, useThreads } from '../notes/comments';
import type { NotePanelTab } from '../notes/NoteActions';
import { NoteSidePanel } from '../notes/NoteSidePanel';
import { NoteStats } from '../notes/note-stats';
import { useNotePanelInTab } from '../notes/panel-in-tab';
import { usePaneWidth } from '../notes/panel-mode';
import { panelTabPref } from '../notes/panel-tabs';
import { usePaneSize } from '../shell/pane-widths';
import { useSource } from '../sources/hooks';
import { useNoteFolders } from '../workspace/tree';

/** The tabs a base has: no text, so no Backlinks or Local Graph of its own. */
const BASE_TABS: readonly NotePanelTab[] = ['info', 'comments', 'history'];

export function BaseColumns({
  id,
  replica,
  children,
}: {
  readonly id: string;
  readonly replica: Yjs14Replica;
  readonly children: ReactNode;
}) {
  const columnsRef = useRef<HTMLDivElement>(null);
  const [panelWidth, setPanelWidth] = usePaneSize('panel');
  const pane = usePaneWidth(columnsRef, panelWidth);
  const [startedWide, setStartedWide] = useState<boolean | null>(null);
  if (pane.measured && startedWide === null) setStartedWide(pane.wide);
  const inTab = useNotePanelInTab(id, startedWide ?? true);
  const { panelMode, setPanelMode, setPanelTab } = inTab;
  const panelTab = BASE_TABS.includes(inTab.panelTab) ? inTab.panelTab : 'info';
  const showPanel = panelMode === 'open';
  useLayoutPart('panel', panelMode);
  const panelOver = showPanel && !pane.wide;
  const trail = useNoteFolders(id);
  const stats = useMemo(() => new NoteStats(), []);
  const threads = useThreads(replica);
  useGoneDeliveries(replica, useSource()?.workspace ?? null);
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState(false);
  const [tabFocus, setTabFocus] = useState(0);

  const openTab = (tab: NotePanelTab) => {
    setPanelTab(tab);
    panelTabPref.write(tab);
    if (!showPanel) setPanelMode('open');
  };
  const togglePanel = (tab: NotePanelTab) => {
    if (showPanel && panelTab === tab) {
      setPanelMode('closed');
      return;
    }
    openTab(tab);
    setTabFocus((count) => count + 1);
  };
  const toggleRef = useRef(togglePanel);
  const openRef = useRef(openTab);
  const flipRef = useRef(() => undefined as void);
  useLayoutEffect(() => {
    toggleRef.current = togglePanel;
    openRef.current = openTab;
    flipRef.current = () => {
      if (showPanel) setPanelMode('closed');
      else openTab(panelTab);
    };
  });
  useCommand('note.togglePanel', () => flipRef.current());
  useCommand('note.backlinks', () => toggleRef.current('info'));
  useCommand('note.comments', () => toggleRef.current('comments'));
  useCommand('note.history', () => toggleRef.current('history'));
  useCommand('note.addNoteComment', () => {
    setNoteDraft(true);
    openRef.current('comments');
    setTabFocus((count) => count + 1);
  });

  return (
    <div
      ref={columnsRef}
      className="note-columns bx-columns"
      data-panel={showPanel ? 'open' : 'closed'}
      data-over={panelOver ? '' : undefined}
      data-tab={showPanel ? panelTab : undefined}
      style={{ '--pm-panel-width': `${panelWidth}rem` } as CSSProperties}
    >
      {children}
      <NoteSidePanel
        id={id}
        only={BASE_TABS}
        kind="base"
        tab={panelTab}
        open={showPanel}
        over={panelOver}
        width={panelWidth}
        onWidth={setPanelWidth}
        columnsRef={columnsRef}
        tabFocus={tabFocus}
        onOpenTab={openTab}
        onToggleTab={togglePanel}
        onClose={() => setPanelMode('closed')}
        replica={replica}
        folder={trail}
        stats={stats}
        addingTag={false}
        onAddingTag={() => undefined}
        threads={threads}
        activeThread={activeThread}
        onActiveThread={(thread) => setActiveThread(thread)}
        noteDraft={noteDraft}
        onNoteDraftDone={() => setNoteDraft(false)}
        floatingThread={null}
      />
    </div>
  );
}
