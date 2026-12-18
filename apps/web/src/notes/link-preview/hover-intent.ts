/**
 * When the link preview (PEN-369) shows and goes: after the pointer rests on a link for
 * SHOW_AFTER_MS, at once with ⌘ (Ctrl elsewhere) held or pressed; it stays while the pointer is
 * over the link or the preview, and goes HIDE_AFTER_MS after it leaves both, so the pointer can
 * cross the gap between them. Another link closes it and shows after its own rest. Pure
 * timing over any target, so it is tested without a page.
 */

export const SHOW_AFTER_MS = 500;
export const HIDE_AFTER_MS = 300;

export interface HoverIntentOptions<T> {
  readonly show: (target: T) => void;
  readonly hide: () => void;
  /** Whether two targets are the same link (the pointer moved within it). */
  readonly same: (a: T, b: T) => boolean;
}

type State<T> =
  | { readonly kind: 'idle' }
  | { readonly kind: 'waiting'; readonly target: T }
  | { readonly kind: 'shown'; readonly target: T }
  | { readonly kind: 'leaving'; readonly target: T };

export class HoverIntent<T> {
  private state: State<T> = { kind: 'idle' };
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: HoverIntentOptions<T>) {}

  /** The link the preview shows, or will show after the rest; null when none. */
  get target(): T | null {
    return this.state.kind === 'idle' ? null : this.state.target;
  }

  get shown(): boolean {
    return this.state.kind === 'shown' || this.state.kind === 'leaving';
  }

  /** The pointer is over a link; `now`: with ⌘ held, no rest. */
  enter(target: T, now: boolean): void {
    const current = this.state;
    if (current.kind !== 'idle' && this.options.same(current.target, target)) {
      if (current.kind === 'leaving') this.keep(target);
      else if (current.kind === 'waiting' && now) this.show(target);
      return;
    }
    if (now) {
      this.show(target);
      return;
    }
    // Another link while one shows: that one goes, and this one waits its rest.
    this.close();
    this.state = { kind: 'waiting', target };
    this.timer = setTimeout(() => this.show(target), SHOW_AFTER_MS);
  }

  /** ⌘ pressed while waiting on a link: it shows at once. */
  now(): void {
    if (this.state.kind === 'waiting') this.show(this.state.target);
  }

  /** The pointer left the link or the preview for somewhere else. */
  leave(): void {
    const current = this.state;
    if (current.kind === 'waiting') {
      this.clear();
      this.state = { kind: 'idle' };
      return;
    }
    if (current.kind !== 'shown') return;
    this.state = { kind: 'leaving', target: current.target };
    this.timer = setTimeout(() => this.close(), HIDE_AFTER_MS);
  }

  /** The pointer came into the preview: it stays. */
  hold(): void {
    if (this.state.kind === 'leaving') this.keep(this.state.target);
  }

  /** Escape, a click, a scroll or the window losing focus: it goes now. */
  close(): void {
    const wasShown = this.shown;
    this.clear();
    this.state = { kind: 'idle' };
    if (wasShown) this.options.hide();
  }

  private keep(target: T): void {
    this.clear();
    this.state = { kind: 'shown', target };
  }

  private show(target: T): void {
    this.clear();
    this.state = { kind: 'shown', target };
    this.options.show(target);
  }

  private clear(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
