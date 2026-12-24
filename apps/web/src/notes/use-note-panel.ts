/**
 * Unified side-panel columns hook across Notes, Bases, and Plugin Items (T51, T53 item 9, A985,
 * A1122, A1980): owns pane width, latched initial width, per-tab persistence, layout telemetry,
 * comment threads + gone-delivery cleanup, and panel-tab command registration.
 */
import type { Yjs14Replica } from '@penmoss/model/yjs14';
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useLayoutPart } from '../analytics';
import { useCommands } from '../commands';
import { usePaneSize } from '../shell';
import { useSource } from '../sources';
import { isWriting } from '../text-field';
import { useGoneDeliveries, useThreads } from './comments';
import type { NotePanelTab, SidePanelTab } from './NoteActions';
import { useNotePanelInTab } from './panel-in-tab';
import { useDefaultPanelMode, usePaneWidth } from './panel-mode';
import { panelTabPref } from './panel-tabs';

/** A preview's panel stays as Settings says (A1564). */
const ignorePanelMode = () => undefined;

const ALL_PANEL_TABS: readonly NotePanelTab[] = [
  'info',
  'backlinks',
  'footnotes',
  'comments',
  'history',
  'graph',
];

const TAB_COMMANDS: ReadonlyArray<readonly [NotePanelTab, string]> = [
  ['info', 'note.backlinks'],
  ['backlinks', 'note.backlinksPanel'],
  ['footnotes', 'note.footnotesPanel'],
  ['comments', 'note.comments'],
  ['history', 'note.history'],
  ['graph', 'note.localGraph'],
];

export function useSidePanel<Tab extends SidePanelTab = NotePanelTab>({
  id,
  replica,
  measureRef,
  allowedTabs = ALL_PANEL_TABS,
  allowExtraTabs = false,
  preview = false,
  onAddNoteComment,
}: {
  readonly id: string;
  readonly replica: Yjs14Replica | null;
  /** Element whose width decides whether the panel sits beside or over the content. */
  readonly measureRef: RefObject<HTMLElement | null>;
  /** Built-in tabs available on this item kind (persisted tab clamps to this list). */
  readonly allowedTabs?: readonly NotePanelTab[];
  /** Whether plugin/chat extra tabs (`panel:*`) may be active alongside built-in tabs. */
  readonly allowExtraTabs?: boolean;
  /** Preview mode reads the default panel setting without writing back to per-tab state. */
  readonly preview?: boolean;
  /** When provided, registers `note.addNoteComment` to start a note-level comment draft. */
  readonly onAddNoteComment?: () => void;
}) {
  const commands = useCommands();
  const source = useSource();

  // The panel's width, dragged by its edge (A1122): the pane is wide when both fit.
  const [panelWidth, setPanelWidth] = usePaneSize('panel');
  const pane = usePaneWidth(measureRef, panelWidth);
  const wide = pane.wide;
  // The pane's width as the item opened (measured before the first paint), for the default.
  const [startedWide, setStartedWide] = useState<boolean | null>(null);
  if (pane.measured && startedWide === null) setStartedWide(pane.wide);

  // In a tab (PEN-140, A1500): its own panel and scroll position, seeded from this item's and
  // this device's memory the first time it shows in it, and written back to both.
  const inTab = useNotePanelInTab(id, startedWide ?? true);
  const [defaultPanel] = useDefaultPanelMode();
  const { tabPage, setPanelTab } = inTab;
  const panelMode = preview ? defaultPanel : inTab.panelMode;
  const setPanelMode = preview ? ignorePanelMode : inTab.setPanelMode;
  const showPanel = panelMode === 'open';
  // The window's layout (PEN-174): the shown item's panel; a preview's is not the window's.
  useLayoutPart('panel', preview ? undefined : panelMode);
  /** The open panel lies over the content: a narrow pane has no room beside it. */
  const panelOver = showPanel && !wide;

  // Optional transient plugin/chat tab (`panel:*`), reset when switching items.
  const [extraState, setExtraState] = useState<{
    readonly forId: string;
    readonly tab: `panel:${string}` | null;
  }>({ forId: id, tab: null });
  const extraTab = allowExtraTabs && extraState.forId === id ? extraState.tab : null;
  const clampedBase = allowedTabs.includes(inTab.panelTab)
    ? inTab.panelTab
    : (allowedTabs[0] ?? 'info');
  const panelTab = (extraTab ?? clampedBase) as Tab;

  // Threads and gone-delivery cleanup for every item surface (Notes, Bases, and Plugin Items, A1980).
  const threads = useThreads(replica);
  useGoneDeliveries(replica, source?.workspace ?? null);

  /**
   * Bumped when a command opened the panel (a key, the palette, a menu, a bar button): the tab it
   * shows then takes focus, so a screen reader names it (T51 review, A936).
   */
  const [tabFocus, setTabFocus] = useState(0);

  /** Opens the panel on `tab`, remembered for this item (open) and this device (built-in tab). */
  const openTab = (tab: Tab) => {
    if (tab.startsWith('panel:')) {
      setExtraState({ forId: id, tab: tab as `panel:${string}` });
    } else {
      setExtraState({ forId: id, tab: null });
      const builtIn = tab as NotePanelTab;
      setPanelTab(builtIn);
      panelTabPref.write(builtIn);
    }
    if (!showPanel) setPanelMode('open');
  };
  const openTabRef = useRef(openTab);
  useLayoutEffect(() => {
    openTabRef.current = openTab;
  });
  /** Opens the panel on Comments. */
  const showComments = useCallback(() => openTabRef.current('comments' as Tab), []);

  /** Where the person was writing when a command opened the panel, which takes focus. */
  const wroteIn = useRef<HTMLElement | null>(null);
  /** Closes the panel, and writing goes on where it was (A2051). */
  const closeToWriting = () => {
    setPanelMode('closed');
    const back = wroteIn.current;
    wroteIn.current = null;
    const focused = document.activeElement;
    if (back?.isConnected && (!isWriting(focused) || focused.closest('.note-side'))) back.focus();
  };
  /** A tab's icon or command: it opens its tab, or closes the panel while that tab shows. */
  const togglePanel = (tab: Tab) => {
    if (showPanel && panelTab === tab) {
      closeToWriting();
      return;
    }
    const focused = document.activeElement;
    if (isWriting(focused)) wroteIn.current = focused;
    openTab(tab);
    setTabFocus((count) => count + 1);
  };
  /** `note.togglePanel`: the panel opens on the tab shown last, or closes. */
  const flipPanel = () => {
    if (showPanel) closeToWriting();
    else openTab(panelTab);
  };
  const togglePanelRef = useRef(togglePanel);
  const flipPanelRef = useRef(flipPanel);
  const addCommentRef = useRef(onAddNoteComment);
  useLayoutEffect(() => {
    togglePanelRef.current = togglePanel;
    flipPanelRef.current = flipPanel;
    addCommentRef.current = onAddNoteComment;
  });

  const allowedKey = allowedTabs.join(',');
  const hasAddComment = onAddNoteComment !== undefined;
  useLayoutEffect(() => {
    const allowed = new Set(allowedKey.split(','));
    const offs: Array<() => void> = [
      commands.register('note.togglePanel', { run: () => flipPanelRef.current() }),
    ];
    for (const [tab, commandId] of TAB_COMMANDS) {
      if (!allowed.has(tab)) continue;
      offs.push(commands.register(commandId, { run: () => togglePanelRef.current(tab as Tab) }));
    }
    if (hasAddComment) {
      offs.push(
        commands.register('note.addNoteComment', {
          run: () => {
            addCommentRef.current?.();
            openTabRef.current('comments' as Tab);
            setTabFocus((count) => count + 1);
          },
        }),
      );
    }
    return () => {
      for (const off of offs) off();
    };
  }, [commands, allowedKey, hasAddComment]);

  return {
    tabPage,
    panelTab,
    panelWidth,
    setPanelWidth,
    showPanel,
    shownTab: showPanel ? panelTab : null,
    panelOver,
    tabFocus,
    threads,
    openTab,
    showComments,
    togglePanel,
    closePanel: () => setPanelMode('closed'),
  };
}
