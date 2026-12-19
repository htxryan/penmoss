/**
 * Bases in the open note on Android (PEN-375): `![[Name.base#View]]` and ```base blocks. The
 * page holds only the open note, so it asks the app (`baseEmbed`), which asks the engine; the
 * engine works the embed out as the Mac's page does, `this` the open note, and the answer comes
 * back with the same `request`. The app says `basesChanged` when the phone's notes or bases
 * change, and the embeds on screen ask again. A plugin's layout, such as a Map, is drawn by the
 * app (PEN-375 B6): its own page laid over the embed's place here, which the page keeps it told of.
 */
import type { BaseEmbed } from '@penmoss/core/bases';
import type { BaseEmbedServices, BaseLayoutMount, ShownBaseEmbed } from '@penmoss/editor';
import { NOTEBOOK_BADGE_COLOURS } from '@penmoss/ui/theme/builtins';
import { BRIDGE_VERSION, type FromEditor, type LayoutBox, type ToEditor } from './protocol';

/** How long an embed waits for the app's answer before it says the base couldn't be read. */
const BASE_EMBED_TIMEOUT_MS = 15_000;

export class LinkedBases {
  private next = 1;
  private readonly asking = new Map<number, (embed: BaseEmbed) => void>();
  private readonly listeners = new Set<() => void>();
  private nextLayout = 1;
  /** The layouts the app draws over their embeds, by id: each one's box, to say a failure in. */
  private readonly layouts = new Map<number, HTMLElement>();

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
      mountLayout: (into, embed) => this.mountLayout(noteId, into, embed),
    };
  }

  /**
   * A plugin's layout (PEN-375 B6): the box keeps its place in the note, and the app lays the
   * plugin's page over it, told again whenever the box moves (the text above it changed, the
   * width did) or the view's rows did. Scrolling moves nothing: the app's page scrolls with this one.
   */
  private mountLayout(noteId: string, into: HTMLElement, embed: ShownBaseEmbed): BaseLayoutMount {
    const id = this.nextLayout++;
    const doc = into.ownerDocument;
    const win = doc.defaultView;
    this.layouts.set(id, into);
    let last = '';
    const boxOf = (): LayoutBox => {
      const rect = into.getBoundingClientRect();
      const page = doc.scrollingElement;
      return {
        x: Math.round(rect.left + (page?.scrollLeft ?? 0)),
        y: Math.round(rect.top + (page?.scrollTop ?? 0)),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const send = (state?: ShownBaseEmbed['layout']) => {
      const box = boxOf();
      const key = JSON.stringify(box);
      if (!state && key === last) return;
      last = key;
      this.post({
        v: BRIDGE_VERSION,
        type: 'baseLayout',
        noteId,
        id,
        viewType: embed.view.type,
        ...(embed.baseId ? { baseId: embed.baseId } : {}),
        ...(state ? { state: state as unknown as Readonly<Record<string, unknown>> } : {}),
        box,
      });
    };
    let frame = 0;
    const moved = () => {
      if (frame || !win) return;
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        if (this.layouts.has(id)) send();
      });
    };
    // The note's body grows or shrinks when text above the embed changes; the box with the width.
    const observer = win && 'ResizeObserver' in win ? new win.ResizeObserver(moved) : null;
    observer?.observe(into);
    observer?.observe(doc.body);
    win?.addEventListener('resize', moved);
    send(embed.layout);
    return {
      update: (next) => {
        if (next.layout) send(next.layout);
      },
      dispose: () => {
        if (!this.layouts.delete(id)) return;
        observer?.disconnect();
        win?.removeEventListener('resize', moved);
        if (frame) win?.cancelAnimationFrame(frame);
        this.post({ v: BRIDGE_VERSION, type: 'baseLayoutGone', noteId, id });
      },
    };
  }

  /** The app couldn't show a layout (PEN-375 B6): its box says why. */
  layoutFailed(id: number, why: string): void {
    const box = this.layouts.get(id);
    if (!box) return;
    const notice = box.ownerDocument.createElement('p');
    notice.className = 'pm-embed-notice';
    notice.textContent = why;
    box.style.height = '';
    box.replaceChildren(notice);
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
