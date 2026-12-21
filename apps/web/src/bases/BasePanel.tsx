/**
 * A base's side panel (PEN-311 item 11): the note panel's Metadata, Comments and History, beside
 * the base as beside a note, with the same strip of tabs, width, memory and commands. A base's
 * threads are on the base as a whole, and an agent reads and answers them as a note's.
 */
import type { Yjs14Replica } from '@penmoss/model/yjs14';
import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { type NotePanelTab, NoteSidePanel, NoteStats, useSidePanel } from '../notes';
import { useNoteFolders } from '../workspace';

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
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState(false);
  const panel = useSidePanel({
    id,
    replica,
    measureRef: columnsRef,
    allowedTabs: BASE_TABS,
    onAddNoteComment: () => setNoteDraft(true),
  });
  const trail = useNoteFolders(id);
  const stats = useMemo(() => new NoteStats(), []);

  return (
    <div
      ref={columnsRef}
      className="note-columns bx-columns"
      data-panel={panel.showPanel ? 'open' : 'closed'}
      data-over={panel.panelOver ? '' : undefined}
      data-tab={panel.shownTab ?? undefined}
      style={{ '--pm-panel-width': `${panel.panelWidth}rem` } as CSSProperties}
    >
      {children}
      <NoteSidePanel
        id={id}
        only={BASE_TABS}
        kind="base"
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
        folder={trail}
        stats={stats}
        addingTag={false}
        onAddingTag={() => undefined}
        threads={panel.threads}
        activeThread={activeThread}
        onActiveThread={(thread) => setActiveThread(thread)}
        noteDraft={noteDraft}
        onNoteDraftDone={() => setNoteDraft(false)}
        floatingThread={null}
      />
    </div>
  );
}
