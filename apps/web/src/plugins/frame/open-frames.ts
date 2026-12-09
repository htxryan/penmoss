/**
 * The plug-in frames open in this window, by plug-in (PEN-296 T3): a plug-in's commands show in
 * the palette while one of its frames is open on an item they apply to (`when`), and running one
 * tells those frames (`command` event). A plug-in has no code running anywhere else.
 */
import type { StartedFrame } from '@penmoss/plugin-runner/host';

interface OpenFrame {
  readonly pluginId: string;
  /** The item's kind (`<plugin id>/<kind>`). */
  readonly kind: string;
  readonly frame: StartedFrame;
}

const open = new Set<OpenFrame>();
const listeners = new Set<() => void>();
let version = 0;

const changed = () => {
  version++;
  for (const listener of listeners) listener();
};

/** A frame that started; the returned function says it went. */
export function frameOpened(pluginId: string, kind: string, frame: StartedFrame): () => void {
  const entry = { pluginId, kind, frame };
  open.add(entry);
  changed();
  return () => {
    if (open.delete(entry)) changed();
  };
}

export const openFrames = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  version: () => version,
  /** The kinds a plug-in's frames are open on now. */
  kinds(pluginId: string): ReadonlySet<string> {
    return new Set([...open].filter((each) => each.pluginId === pluginId).map((each) => each.kind));
  },
  /** Tells a plug-in's frames on `kinds` to run one of its commands. */
  run(pluginId: string, commandId: string, kinds: ReadonlySet<string> | null): boolean {
    let told = false;
    for (const each of open) {
      if (each.pluginId !== pluginId || (kinds && !kinds.has(each.kind))) continue;
      each.frame.emit('command', { id: commandId });
      told = true;
    }
    return told;
  },
};
