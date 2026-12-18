/**
 * The main window's tabs for the window's lifetime (PEN-140, A1496, A1497): the state
 * (state.ts), the address that follows its active page, and saving it for the next launch.
 *
 * The router hands it the window's history (`setHistoryDriver`): `navigate` goes to the active
 * tab, and Back and Forward step its entries. The address is written with the History API: a
 * page opened in the tab pushes a browser entry, and anything else (a switch, a step) replaces
 * it, so a reload starts from the active tab's page. The browser's own Back and Forward (a
 * browser's buttons and keys, `popstate`) step the active tab too, by as many entries as the
 * browser moved.
 *
 * With panes (PEN-368) the controller holds the window's layout (layout.ts): the address, Back,
 * Forward and the commands follow the focused pane, and each pane's strip reaches its own group
 * through a `GroupTabs` view (`group(id)`), which offers the same calls as the controller.
 */
import {
  browserEntryIndex,
  setHistoryDriver,
  writeAddress,
  type HistoryDriver,
  type HistoryPlace,
} from '../router';
import type { KeyValueStore } from '../shell/key-value';
import { loadLayout, saveLayout } from './persist';
import {
  closeGroup,
  cycleFocus,
  focusedTabs,
  focusGroup,
  groupCount,
  groupOfTab,
  groupOrder,
  mapGroups,
  moveTabToGroup,
  moveTabToSplit,
  nextGroup,
  paneShowing,
  setRatio,
  setStacked,
  settleLayout,
  singleLayout,
  splitGroup,
  withFocused,
  withGroup,
  type LayoutState,
  type SplitDirection,
} from './layout';
import {
  activate,
  activePath,
  activeTab,
  closeOthers,
  closeRight,
  closeTab,
  closeTabsShowing,
  currentEntry,
  cycle,
  dropUnknown,
  forgetPanel,
  duplicateTab,
  historyPlaceOf,
  initialState,
  leaveSettings,
  moveTab,
  navigateActive,
  noteIdOfPath,
  openTab,
  randomId,
  reopenClosed,
  restoreTabs,
  retarget,
  selectLast,
  selectNth,
  setPinned,
  showInTab,
  step,
  stepTarget,
  isHomePath,
  withoutHome,
  switchToTab,
  updateEntry,
  HOME_PATH,
  MAX_CLOSED,
  NEW_TAB_PATH,
  type ClosedTab,
  type Closing,
  type Entry,
  type IdMaker,
  type PanelState,
  type TabsState,
} from './state';
import { appLocation } from '../address';
import type { TabsApi } from './api';

/** How long after a change the tabs are saved (and at once as the page goes, A228). */
const SAVE_MS = 300;

export interface TabsOptions {
  readonly storage: KeyValueStore | null;
  readonly ids?: IdMaker;
  /** The address when the window loaded: the saved tabs are shown around it. */
  readonly location?: string;
}

type Listener = () => void;

export class TabsController implements HistoryDriver, TabsApi {
  private layout: LayoutState;
  private readonly listeners = new Set<Listener>();
  private readonly ids: IdMaker;
  private readonly storage: KeyValueStore | null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Closing (`closeWindow`): saves nothing more. */
  private closed = false;
  /** The browser entry the address is at (`history.state.penmossIndex`). */
  private browserIndex = 0;
  private placeCache: HistoryPlace = { back: false, forward: false };
  /** Notes Back and Forward pass over (in Trash): the shell tells (`setGone`, TabsWatcher). */
  private gone: (noteId: string) => boolean = () => false;
  /** Each pane's view, made once (its strip's context). */
  private readonly views = new Map<string, GroupTabs>();
  /** The last split (Ryan, L7): the panes it narrowed, whose notes close their panels. */
  private split_: PaneSplit = { seq: 0, at: 0, groups: [] };
  /** Whether saved tabs were found at launch (then they, not the last note, open). */
  readonly restored: boolean;
  /**
   * The note the window was opened at, if any (a deep link, a reload): never dropped as unknown,
   * since a notebook still cloning may not know it yet; it shows "Opening the note…" meanwhile.
   */
  readonly launchNote: string | null;
  /** Whether the window opened on Home (a launch, the window reopened): On Launch applies. */
  readonly launchedHome: boolean;

  constructor(options: TabsOptions) {
    this.ids = options.ids ?? randomId;
    this.storage = options.storage;
    // A session saved before A1594 can hold Home tabs: they go.
    const loaded = loadLayout(options.storage);
    const saved = loaded
      ? settleLayout(
          mapGroups(loaded, (tabs) => withoutHome(tabs, this.ids)),
          this.ids,
        )
      : null;
    this.restored = saved !== null;
    this.launchNote = noteIdOfPath(options.location ?? HOME_PATH);
    const at = options.location ?? HOME_PATH;
    this.launchedHome = at === HOME_PATH || at === '';
    const location = at === NEW_TAB_PATH ? HOME_PATH : at;
    this.layout = saved
      ? withFocused(saved, (tabs) => startFrom(tabs, at, this.ids), this.ids)
      : singleLayout(initialState(this.ids, location), this.ids);
    if (at === NEW_TAB_PATH) this.newTabAsked = true;
  }

  /** The focused pane's tabs (every pane's, with one pane). */
  getState = (): TabsState => focusedTabs(this.layout);

  /** The window's panes. */
  getLayout = (): LayoutState => this.layout;

  /** The focused pane's tabs, for the calls that change them. */
  private get state(): TabsState {
    return focusedTabs(this.layout);
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Starts following the window: its address, `popstate`, and saving as the page goes. */
  attach(): () => void {
    this.browserIndex = browserEntryIndex();
    writeAddress(activePath(this.state), 'replace', this.browserIndex);
    const onPop = (event: PopStateEvent) => this.popped(event.state);
    const onHide = () => this.flush();
    window.addEventListener('popstate', onPop);
    window.addEventListener('pagehide', onHide);
    setHistoryDriver(this);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('pagehide', onHide);
      setHistoryDriver(null);
      this.flush();
    };
  }

  /** Saves now (before quitting, as the page goes). */
  flush(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.persist();
  }

  /**
   * The window is closing (A1577): saves now, and never again. It goes from the screen at once
   * while its page still pushes, and a main window opened meanwhile has the tabs from here on;
   * this page's later saves (its `pagehide` as it goes) would write over them.
   */
  closeWindow(): void {
    this.flush();
    this.closed = true;
  }

  private persist(): void {
    if (!this.closed) saveLayout(this.storage, this.layout);
  }

  /** Which notes Back and Forward pass over (a note in Trash deeper in a tab's history). */
  setGone(gone: (noteId: string) => boolean): void {
    this.gone = gone;
  }

  private skipIn =
    (tabs: TabsState) =>
    (entry: Entry): boolean => {
      // Home is no tab's page (A1594): only the empty window's, under Settings opened there. Beside
      // other tabs it is passed over; so is a note in Trash (A1501).
      if (isHomePath(entry.path)) return tabs.tabs.length > 1;
      const note = noteIdOfPath(entry.path);
      return note !== null && this.gone(note);
    };

  private skip = (entry: Entry): boolean => this.skipIn(this.state)(entry);

  /** Takes the focused pane's next tabs (see `commitLayout`). */
  private commit(proposed: TabsState, mode: 'push' | 'replace' = 'replace'): void {
    if (proposed === this.state) return;
    this.commitLayout(
      withFocused(this.layout, () => proposed, this.ids),
      mode,
    );
  }

  /**
   * Takes the next layout. The address follows the focused pane's page: `push` writes a new
   * browser entry when that page is new, otherwise the current entry changes in place.
   */
  private commitLayout(proposed: LayoutState, mode: 'push' | 'replace' = 'replace'): void {
    if (proposed === this.layout) return;
    const next = settleLayout(proposed, this.ids);
    const before = this.layout;
    this.layout = next;
    const was = focusedTabs(before);
    const now = focusedTabs(next);
    const pathChanged = activePath(was) !== activePath(now);
    const moved =
      pathChanged ||
      before.focused !== next.focused ||
      was.active !== now.active ||
      activeTab(was) !== activeTab(now);
    if (moved && typeof window !== 'undefined') {
      if (mode === 'push' && pathChanged) this.browserIndex++;
      writeAddress(
        activePath(now),
        mode === 'push' && pathChanged ? 'push' : 'replace',
        this.browserIndex,
      );
    }
    for (const listener of [...this.listeners]) listener();
    this.scheduleSave();
  }

  // The router's side (HistoryDriver).

  navigate(path: string, replace: boolean): void {
    const next = navigateActive(this.state, path, { replace, ids: this.ids });
    this.commit(next, replace ? 'replace' : 'push');
  }

  back(): void {
    this.commit(step(this.state, -1, this.skip));
  }

  forward(): void {
    this.commit(step(this.state, 1, this.skip));
  }

  /** The page Back (-1) or Forward (1) would show in the active tab, or null. */
  target(delta: 1 | -1): string | null {
    return stepTarget(this.state, delta, this.skip)?.path ?? null;
  }

  /** The same, in pane `group`'s active tab. */
  targetIn(group: string, delta: 1 | -1): string | null {
    const tabs = this.layout.groups[group];
    return tabs ? (stepTarget(tabs, delta, this.skipIn(tabs))?.path ?? null) : null;
  }

  place(): HistoryPlace {
    const place = historyPlaceOf(this.state, this.skip);
    if (place.back !== this.placeCache.back || place.forward !== this.placeCache.forward) {
      this.placeCache = place;
    }
    return this.placeCache;
  }

  open(path: string, background: boolean): void {
    this.commit(openTab(this.state, path, { background, ids: this.ids }));
  }

  /** For a page from outside: the tab already showing it in any pane, else a new one here. */
  show(path: string): void {
    const note = noteIdOfPath(path);
    const showing = note === null ? null : paneShowing(this.layout, note);
    if (showing !== null && showing.group !== this.layout.focused) {
      const focused = focusGroup(this.layout, showing.group);
      this.commitLayout(
        withFocused(focused, (tabs) => switchToTab(tabs, showing.tab, path), this.ids),
      );
      return;
    }
    this.commit(showInTab(this.state, path, this.ids));
  }

  reveal(path: string, intent: 'current' | 'background' | 'foreground'): boolean {
    const note = noteIdOfPath(path);
    const showing = note === null ? null : paneShowing(this.layout, note);
    if (showing === null) return false;
    // Behind: no second tab of it; the tab that has it is pointed out.
    if (intent === 'background') {
      flashTab(showing.tab);
      return true;
    }
    // The tab on screen has it already: a plain click goes there as it always did.
    if (showing.group === this.layout.focused && showing.tab === this.state.active) {
      return intent !== 'current';
    }
    const focused = focusGroup(this.layout, showing.group);
    this.commitLayout(
      withFocused(focused, (tabs) => switchToTab(tabs, showing.tab, path), this.ids),
    );
    return true;
  }

  /** The browser went back or forward (its buttons, `history.go`): the active tab follows. */
  private popped(state: unknown): void {
    const marked =
      typeof state === 'object' &&
      state !== null &&
      typeof (state as Record<string, unknown>)['penmossIndex'] === 'number';
    if (!marked) {
      // An entry the app did not make (a script's `pushState`, then `popstate`): a page opened
      // in the active tab, as `navigate` would.
      const path = appLocation();
      this.browserIndex++;
      this.layout = settleLayout(
        withFocused(this.layout, (tabs) => navigateActive(tabs, path, { ids: this.ids }), this.ids),
        this.ids,
      );
      writeAddress(activePath(this.state), 'replace', this.browserIndex);
      for (const listener of [...this.listeners]) listener();
      this.scheduleSave();
      return;
    }
    const index = browserEntryIndex(state);
    const delta = index - this.browserIndex;
    this.browserIndex = index;
    let next = this.state;
    for (let count = 0; count < Math.abs(delta); count++) {
      next = step(next, delta < 0 ? -1 : 1, this.skip);
    }
    // The browser's address is that entry's: back to the active tab's page.
    this.layout = settleLayout(
      withFocused(this.layout, () => next, this.ids),
      this.ids,
    );
    writeAddress(activePath(this.state), 'replace', this.browserIndex);
    for (const listener of [...this.listeners]) listener();
    this.scheduleSave();
  }

  private scheduleSave(): void {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.persist();
    }, SAVE_MS);
  }

  // The tabs' own commands.

  /** Settings' "← Notes": back to the tab's page before Settings; false when it has none. */
  leaveSettings(): boolean {
    const next = leaveSettings(this.state);
    if (next === null) return false;
    this.commit(next);
    return true;
  }

  /**
   * A new tab asked for from outside the window (a note window's ⌘T, `/?tab=new` at launch): the
   * window's New Tab picker opens for it (A1594). Taken once by whoever shows the picker.
   */
  private newTabAsked = false;

  askNewTab(): void {
    this.newTabAsked = true;
    for (const listener of [...this.listeners]) listener();
  }

  takeNewTabAsk(): boolean {
    const asked = this.newTabAsked;
    this.newTabAsked = false;
    return asked;
  }

  /** Opens `path` in a new tab dropped at `at` in the strip (a note dragged onto it), in front. */
  openAt(path: string, at: number): void {
    this.commit(openTab(this.state, path, { background: false, ids: this.ids, at }));
  }

  /** The pane holding tab `id`, the focused one for an id none holds. */
  private groupFor(id: string): string {
    return groupOfTab(this.layout, id) ?? this.layout.focused;
  }

  /** Pane `group`'s tabs changed by `change`, without moving the focus. */
  private commitIn(group: string, change: (tabs: TabsState) => TabsState): void {
    this.commitLayout(withGroup(this.layout, group, change, this.ids));
  }

  /**
   * Closes a tab. `fromKey` (⌘W, Close Tab from the menu) leaves a pinned tab open (A1499); its
   * own menu's Close Tab closes it.
   */
  close(id: string = this.state.active, options: { readonly fromKey?: boolean } = {}): void {
    const group = this.groupFor(id);
    const tab = this.layout.groups[group]?.tabs.find((item) => item.id === id);
    if (!tab || (options.fromKey && tab.pinned)) return;
    this.commitIn(group, (tabs) => closeTab(tabs, id, this.ids));
  }

  closeOthers(id: string = this.state.active): void {
    this.commitIn(this.groupFor(id), (tabs) => closeOthers(tabs, id));
  }

  closeRight(id: string = this.state.active): void {
    this.commitIn(this.groupFor(id), (tabs) => closeRight(tabs, id));
  }

  reopenClosed(usable?: (noteId: string) => boolean): void {
    this.commit(reopenClosed(this.state, usable ?? ((note) => !this.gone(note)), this.ids));
  }

  /** Tab `id` shown, and its pane focused (a click on it in any pane's strip). */
  activate(id: string): void {
    const group = this.groupFor(id);
    this.commitLayout(
      withGroup(focusGroup(this.layout, group), group, (tabs) => activate(tabs, id), this.ids),
    );
  }

  cycle(delta: 1 | -1): void {
    this.commit(cycle(this.state, delta));
  }

  selectNth(n: number): void {
    this.commit(selectNth(this.state, n));
  }

  selectLast(): void {
    this.commit(selectLast(this.state));
  }

  move(id: string, to: number): void {
    this.commitIn(this.groupFor(id), (tabs) => moveTab(tabs, id, to));
  }

  setPinned(id: string, pinned: boolean): void {
    this.commitIn(this.groupFor(id), (tabs) => setPinned(tabs, id, pinned));
  }

  duplicate(id: string = this.state.active): void {
    const group = this.groupFor(id);
    this.commitLayout(
      withGroup(
        focusGroup(this.layout, group),
        group,
        (tabs) => duplicateTab(tabs, id, this.ids),
        this.ids,
      ),
    );
  }

  /** The scroll position and panel of tab `id`'s page, if it still shows `path`. */
  remember(id: string, path: string, change: { scrollTop?: number; panel?: PanelState }): void {
    const group = groupOfTab(this.layout, id);
    if (group === null) return;
    const before = this.layout.groups[group]!;
    const after = updateEntry(before, id, change, path);
    if (after === before) return;
    // Not a navigation: the address stays, and nothing re-renders but the tabs' own followers.
    this.layout = { ...this.layout, groups: { ...this.layout.groups, [group]: after } };
    this.scheduleSave();
  }

  /** A note moved to another notebook from this window: its tabs follow it (A1501). */
  retarget(from: string, to: string): void {
    this.commitLayout(mapGroups(this.layout, (tabs) => retarget(tabs, from, to)));
  }

  /** Closes the tabs showing a note `gone` names, in every pane; returns what closed (for Restore). */
  closeShowing(gone: (noteId: string) => boolean): readonly ClosedTab[] {
    const all: ClosedTab[] = [];
    const next = mapGroups(this.layout, (tabs) => {
      const closing: Closing = closeTabsShowing(tabs, gone, this.ids);
      all.push(...closing.closed);
      return closing.state;
    });
    this.commitLayout(next);
    return all;
  }

  /** Puts closed tabs back where they were (Restore on a toast), in the focused pane. */
  restore(tabs: readonly ClosedTab[]): void {
    this.commit(restoreTabs(this.state, tabs));
  }

  /** Drops the pages of notes no open notebook knows, once they are all read (A1496). */
  dropUnknown(known: (noteId: string) => boolean): void {
    this.commitLayout(mapGroups(this.layout, (tabs) => dropUnknown(tabs, known, this.ids)));
  }

  // The panes (PEN-368).

  /** Pane `group`'s view: its strip's controller. */
  group(group: string): GroupTabs {
    let view = this.views.get(group);
    if (!view) {
      view = new GroupTabs(this, group);
      this.views.set(group, view);
    }
    return view;
  }

  /** Focuses pane `group` (a click or focus in it). */
  focus(group: string): void {
    this.commitLayout(focusGroup(this.layout, group));
  }

  /** Focus Next Pane (1), Focus Previous Pane (-1). */
  cycleFocus(delta: 1 | -1): void {
    this.commitLayout(cycleFocus(this.layout, delta));
  }

  /** Split Right (`row`) or Split Down (`column`): tab `tabId` of its pane, its active by default. */
  split(direction: SplitDirection, tabId?: string): void {
    const group = tabId === undefined ? this.layout.focused : this.groupFor(tabId);
    const before = this.layout;
    this.markSplit(
      before,
      splitGroup(before, group, direction, {
        ids: this.ids,
        ...(tabId === undefined ? {} : { tabId }),
      }),
      group,
    );
  }

  /** The last split: the panes it narrowed (the one split and the new one), and when. */
  lastSplit(): PaneSplit {
    return this.split_;
  }

  /** Commits a split of pane `target`, noting the panes it narrowed before listeners hear of it. */
  private markSplit(before: LayoutState, proposed: LayoutState, target: string): void {
    if (proposed === before) return;
    const old = new Set(groupOrder(before.tree));
    const fresh = groupOrder(proposed.tree).filter((id) => !old.has(id));
    this.split_ = { seq: this.split_.seq + 1, at: Date.now(), groups: [target, ...fresh] };
    this.commitLayout(proposed);
  }

  /** Whether the focused pane can split now (not a bare Home, under the limit). */
  canSplit(): boolean {
    return (
      splitGroup(this.layout, this.layout.focused, 'row', { ids: () => 'probe' }) !== this.layout
    );
  }

  /** Close Pane: the pane's tabs to the closed list; the focused pane by default. */
  closePane(group: string = this.layout.focused): void {
    this.commitLayout(closeGroup(this.layout, group));
  }

  /** A tab from another pane moved into the focused pane at `at`. */
  adopt(id: string, at?: number): void {
    this.moveToPane(id, this.layout.focused, at);
  }

  /** Tab `tabId` moved into pane `to` at `at` (a drop on its strip), there in front. */
  moveToPane(tabId: string, to: string, at?: number): void {
    this.commitLayout(moveTabToGroup(this.layout, tabId, to, at));
  }

  /** Move Tab to Next Pane: tab `tabId` (the focused pane's active by default). */
  moveToNextPane(tabId: string = this.state.active): void {
    const from = this.groupFor(tabId);
    const to = nextGroup(this.layout, from);
    if (to !== null) this.moveToPane(tabId, to);
  }

  /** Tab `tabId` dropped on an edge of pane `target`: a new pane there. */
  moveToSplit(
    tabId: string,
    target: string,
    direction: SplitDirection,
    side: 'before' | 'after',
  ): void {
    this.markSplit(
      this.layout,
      moveTabToSplit(this.layout, tabId, target, direction, side, this.ids),
      target,
    );
  }

  /** A divider moved: its split's first side's share. */
  resize(split: string, ratio: number): void {
    this.commitLayout(setRatio(this.layout, split, ratio));
  }

  /** Stack Tabs on or off for pane `group` (the focused one by default). */
  setStacked(on: boolean, group: string = this.layout.focused): void {
    this.commitLayout(setStacked(this.layout, group, on));
  }

  /** How many panes the window has. */
  paneCount(): number {
    return groupCount(this.layout);
  }

  /** The panes in reading order. */
  panes(): string[] {
    return groupOrder(this.layout.tree);
  }

  /**
   * The window's whole layout replaced (a saved workspace opened, PEN-374, or its Undo): the
   * address follows its focused pane. A note `known` doesn't know leaves its tab; every pane's
   * closed tabs of now stay reopenable from the focused one.
   */
  replaceLayout(next: LayoutState, known?: (noteId: string) => boolean): void {
    const closed = Object.values(this.layout.groups).flatMap((group) => group.closed);
    const kept = known ? mapGroups(next, (tabs) => dropUnknown(tabs, known, this.ids)) : next;
    const settled = settleLayout(kept, this.ids);
    const merged = withFocused(
      settled,
      (focused) => ({ ...focused, closed: [...focused.closed, ...closed].slice(-MAX_CLOSED) }),
      this.ids,
    );
    this.commitLayout(merged, 'push');
  }
}

/** A split's mark: a count, when, and the panes it narrowed (Ryan, L7: their panels close). */
export interface PaneSplit {
  readonly seq: number;
  readonly at: number;
  readonly groups: readonly string[];
}

/**
 * One pane's tabs, as its strip, menu and page see them (PEN-368): the same calls as the
 * controller, on this pane's group. Showing a tab or opening one from here focuses the pane.
 */
export class GroupTabs implements TabsApi {
  /** The group's tabs as last seen (a pane on its way out keeps drawing them). */
  private last: TabsState;

  constructor(
    private readonly controller: TabsController,
    readonly id: string,
  ) {
    this.last = controller.getLayout().groups[id] ?? controller.getState();
  }

  getState = (): TabsState => {
    const now = this.controller.getLayout().groups[this.id];
    if (now) this.last = now;
    return this.last;
  };

  subscribe = (listener: Listener): (() => void) => this.controller.subscribe(listener);

  /** Whether this pane is the focused one. */
  get focused(): boolean {
    return this.controller.getLayout().focused === this.id;
  }

  private focusHere(): void {
    this.controller.focus(this.id);
  }

  activate(id: string): void {
    this.controller.activate(id);
  }

  close(id: string = this.getState().active, options: { readonly fromKey?: boolean } = {}): void {
    this.controller.close(id, options);
  }

  closeOthers(id: string = this.getState().active): void {
    this.controller.closeOthers(id);
  }

  closeRight(id: string = this.getState().active): void {
    this.controller.closeRight(id);
  }

  duplicate(id: string = this.getState().active): void {
    this.controller.duplicate(id);
  }

  move(id: string, to: number): void {
    if (groupOfTab(this.controller.getLayout(), id) === this.id) this.controller.move(id, to);
    else this.controller.moveToPane(id, this.id, to);
  }

  setPinned(id: string, pinned: boolean): void {
    this.controller.setPinned(id, pinned);
  }

  remember(id: string, path: string, change: { scrollTop?: number; panel?: PanelState }): void {
    this.controller.remember(id, path, change);
  }

  open(path: string, background: boolean): void {
    this.focusHere();
    this.controller.open(path, background);
  }

  openAt(path: string, at: number): void {
    this.focusHere();
    this.controller.openAt(path, at);
  }

  target(delta: 1 | -1): string | null {
    return this.controller.targetIn(this.id, delta);
  }

  askNewTab(): void {
    this.focusHere();
    this.controller.askNewTab();
  }

  leaveSettings(): boolean {
    return this.controller.leaveSettings();
  }

  /** The tab `id` from any pane moved here at `at` (a drop on this pane's strip). */
  adopt(id: string, at?: number): void {
    this.controller.moveToPane(id, this.id, at);
  }

  split(direction: SplitDirection, tabId?: string): void {
    this.controller.split(direction, tabId);
  }
}

/**
 * The saved tabs, around the address the window loaded at: Home (a launch) shows the saved
 * active tab; the same page is a reload; a note is opened from outside (a deep link), so its tab,
 * or a new one; any other page (Settings) shows in the active tab.
 */
function startFrom(saved: TabsState, location: string, ids: IdMaker): TabsState {
  // A launch shows the tab's page, not Settings it was left on (full-window, A1497).
  if (location === HOME_PATH || location === '') {
    return leaveSettings(saved) ?? navigateActive(saved, HOME_PATH, { ids });
  }
  // A note window's ⌘T as the window loads: the tabs as they were, and the picker (A1594).
  if (location === NEW_TAB_PATH) return leaveSettings(saved) ?? saved;
  if (currentEntry(activeTab(saved)).path === location) return saved;
  // A note opened from outside as the window loads (a deep link): its tab, or a new one, its
  // panel as the note itself remembers it (A985).
  if (noteIdOfPath(location) !== null) return forgetPanel(showInTab(saved, location, ids));
  return navigateActive(saved, location, { ids });
}

let main: TabsController | null = null;
let detach: (() => void) | null = null;

/** The main window's tabs; null in a note window, the capture window and tests without them. */
export const mainTabs = (): TabsController | null => main;

/** Gives the main window its tabs (main.tsx, before the first render). */
export function installMainTabs(options: TabsOptions): TabsController {
  detach?.();
  main = new TabsController(options);
  detach = main.attach();
  return main;
}

/** For tests: no tabs again. */
export function uninstallMainTabs(): void {
  detach?.();
  detach = null;
  main = null;
}

/**
 * Points out a tab that already has the note a ⌘-click asked for (A1574): a short pulse of the
 * hover colour, none with Reduce Motion. Only where the strip is drawn.
 */
function flashTab(id: string): void {
  if (typeof document === 'undefined') return;
  const tab = document.querySelector<HTMLElement>(`.tab-strip [data-tab-id="${CSS.escape(id)}"]`);
  if (!tab || typeof tab.animate !== 'function') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  tab.animate(
    [{ backgroundColor: 'var(--pm-active)' }, { backgroundColor: 'var(--pm-active)' }, {}],
    { duration: 700, easing: 'ease-out' },
  );
}
