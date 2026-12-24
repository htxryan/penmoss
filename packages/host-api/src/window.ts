/** Native menus, clipboard, theme, compact title bar and menu bar icon host contracts. */

/** One native menu item: a command, its title and its current shortcut. */
export interface DesktopMenuItem {
  readonly id: string;
  readonly title: string;
  /** The command's combinations (`Mod+Shift+E`); the menu shows the first it can. */
  readonly keys: readonly string[];
  /** False when the command cannot run now: the item is greyed out, as a Mac app's are (A526). */
  readonly enabled?: boolean;
  /** A checkbox item, ticked or not (T46: View → Keep on top, A720). Absent: a plain item. */
  readonly checked?: boolean;
  /** The submenu it sits in, where its group's first item with the same one is. */
  readonly submenu?: string;
}

/** A top-level menu, its items in groups (separators between groups). */
export interface DesktopMenu {
  readonly label: string;
  readonly groups: ReadonlyArray<readonly DesktopMenuItem[]>;
}

export interface MenuCommandEvent {
  readonly id: string;
  /** The menu took the item's shortcut itself (the page may not have seen the key). */
  readonly accelerator: string | null;
}

export interface ClipboardWrite {
  readonly text: string;
  readonly html?: string;
  readonly markdown?: string;
}

export interface CaptureHotkey {
  readonly accelerator: string;
  /** False when another app holds it (the hotkey then does nothing). */
  readonly registered: boolean;
  /** False on a Mac, where another app may take the keys although registering worked. */
  readonly certain: boolean;
}

export interface DesktopTheme {
  readonly light: string;
  readonly dark: string;
  readonly mode: 'light' | 'dark' | 'system';
}

/** A main or note window's own state in the Mac app (T46, T47). */
export interface MacWindowState {
  /** Pinned above other apps' windows (A720). */
  readonly keepOnTop: boolean;
  /** In full screen: the traffic lights hide, and so does the room left for them (A722). */
  readonly fullScreen: boolean;
  /** View → Zoom In and Zoom Out (A2056), 1 for the actual size: the traffic lights do not grow. */
  readonly zoom: number;
}

/**
 * The Mac's window behaviours (T46, T47; A720–A725): keep on top and the compact title bar, in
 * main and note windows only. Absent in a browser and the capture window.
 */
export interface MacWindow {
  /**
   * How this window opened: `compact`, the traffic lights in the app's own first row (A722),
   * or `native`, macOS's title bar (the setting turned off, A724).
   */
  readonly titleBar: 'compact' | 'native';
  state(): Promise<MacWindowState | null>;
  onState(listener: (state: MacWindowState) => void): () => void;
  /** Pins or unpins this window; answers its state after. */
  setKeepOnTop(keepOnTop: boolean): Promise<MacWindowState | null>;
  /**
   * Settings → Appearance → Compact title bar (A724), only just after a key press or click: the
   * app asks first, stores every window's notes, then reopens the windows. Answers whether it
   * is on now, and whether the windows reopen (not when a window could not store its notes:
   * the app says so in a dialog).
   */
  setCompactTitleBar(
    compact: boolean,
  ): Promise<{ readonly compact: boolean; readonly reopened: boolean } | null>;
}

/** A Quick Access note as the menu bar icon's menu lists it (T51, A946): '' for no title. */
export interface MenuBarPin {
  readonly id: string;
  readonly title: string;
}

/**
 * The menu bar icon (T51 item 17, A945): this Mac's own preference, off by default, and the Quick
 * Access notes its menu lists. Main and note windows on a Mac only; `setQuickAccess` in the main
 * window only. Absent in a browser.
 */
export interface MenuBar {
  /** Whether the icon shows; null when main refuses to say. */
  shown(): Promise<boolean | null>;
  /** Shows or hides it, only just after a key press or click; answers whether it shows now. */
  setShown(shown: boolean): Promise<boolean | null>;
  /** The Quick Access notes the menu lists, in pin order (A946). */
  setQuickAccess?(pins: readonly MenuBarPin[]): void;
}
