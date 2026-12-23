/**
 * Minimizing on a Mac without a Dock item (A2036): the Dock shows Penmoss's icon and
 * nothing for its windows. A small native addon (native/minimize.m) hides a window where macOS
 * would minimize it into the Dock, and says so here. Such a window is `isMinimized() === false`
 * and hidden; the window registry keeps it among the minimized ones, and `bringBack`
 * (windows/window-common.ts) shows it again.
 *
 * Without the addon (off a Mac, or one that did not load) windows minimize as macOS does it.
 */
import { createRequire } from 'node:module';

/** What native/minimize.m exports. */
export interface MinimizeAddon {
  start(minimized: (id: number) => void): void;
  watch(handle: Buffer, id: number): void;
}

/** The BrowserWindow parts this reads. */
interface MinimizableWindow {
  readonly id: number;
  getNativeWindowHandle(): Buffer;
}

export interface DockMinimize {
  /** From now on `window` minimizes without a Dock item. */
  watch(window: MinimizableWindow): void;
}

export function createDockMinimize(deps: {
  /** The addon's file (config.ts), or null where there is none. */
  readonly file: string | null;
  /** The window with this id was just minimized, hidden rather than in the Dock. */
  readonly minimized: (id: number) => void;
  readonly log: (message: string) => void;
  readonly load?: (file: string) => MinimizeAddon;
}): DockMinimize {
  const load = deps.load ?? ((file) => createRequire(file)(file) as MinimizeAddon);
  let addon: MinimizeAddon | null = null;
  if (deps.file) {
    try {
      addon = load(deps.file);
      addon.start(deps.minimized);
    } catch (error) {
      addon = null;
      deps.log(`windows minimize into the Dock, the addon did not load: ${String(error)}`);
    }
  }
  return {
    watch(window) {
      try {
        addon?.watch(window.getNativeWindowHandle(), window.id);
      } catch (error) {
        deps.log(`a window minimizes into the Dock: ${String(error)}`);
      }
    },
  };
}
