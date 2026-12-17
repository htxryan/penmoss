/**
 * Bases in the open note on Android (PEN-375): `![[Name.base#View]]` and ```base blocks. The
 * page holds only the open note, so it asks the app (`baseEmbed`), which asks the engine; the
 * engine works the embed out as the Mac's page does, `this` the open note, and the answer comes
 * back with the same `request`. The app says `basesChanged` when the phone's notes or bases
 * change, and the embeds on screen ask again. A plugin's layout shows in its base, not here.
 */
import type { BaseEmbed } from '@penmoss/core/bases';
import type { BaseEmbedServices } from '@penmoss/editor';
import { NOTEBOOK_BADGE_COLOURS } from '@penmoss/ui/theme/builtins';
import { BRIDGE_VERSION, type FromEditor, type ToEditor } from './protocol';

/** How long an embed waits for the app's answer before it says the base couldn't be read. */
export const BASE_EMBED_TIMEOUT_MS = 15_000;

export class LinkedBases {
  private next = 1;
  private readonly asking = new Map<number, (embed: BaseEmbed) => void>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly post: (message: FromEditor) => void,
    private readonly timeoutMs: number = BASE_EMBED_TIMEOUT_MS,
  ) {}

  /** The services the open note's editor draws its base embeds with. */
  services(noteId: string): BaseEmbedServices {
    return {
      embed: (ask) =>
        new Promise((resolve) => {
          const request = this.next++;
          this.asking.set(request, resolve);
          setTimeout(() => {
            if (!this.asking.delete(request)) return;
            resolve({ kind: 'invalid', problems: ['the app didn’t answer.'] });
          }, this.timeoutMs);
          this.post({
            v: BRIDGE_VERSION,
            type: 'baseEmbed',
            noteId,
            request,
            ...('target' in ask ? { target: ask.target } : { yaml: ask.yaml }),
            ...(ask.view ? { view: ask.view } : {}),
          });
        }),
      subscribe: (listener) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      },
      // A base opens on its own screen, as a link to it does.
      openBase: (baseId) => this.post({ v: BRIDGE_VERSION, type: 'openNote', noteId: baseId }),
      openNote: (id) => this.post({ v: BRIDGE_VERSION, type: 'openNote', noteId: id }),
      optionHex: (colour) =>
        (NOTEBOOK_BADGE_COLOURS as Readonly<Record<string, string>>)[colour ?? ''] ??
        NOTEBOOK_BADGE_COLOURS.slate,
    };
  }

  /** The app's answer to `baseEmbed`. */
  received(message: Extract<ToEditor, { type: 'baseEmbed' }>): void {
    const done = this.asking.get(message.request);
    if (!done) return;
    this.asking.delete(message.request);
    done(message.embed as unknown as BaseEmbed);
  }

  /** The phone's notes or bases changed: every embed on screen asks again. */
  changed(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
