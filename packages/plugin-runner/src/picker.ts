import { bestEffort } from '@penmoss/core/best-effort';
/**
 * Comment on an Element (PEN-297 T8), in a page's frame: the runner's own code, before the
 * page's, picks an element when the viewer asks (`page.pick`): an outline follows the pointer,
 * a click or a tap picks, Esc cancels; what it picked (its selector, its text and its opening
 * tag, to find it in the source) goes back as `page.picked`. `page.outline` outlines an element
 * a thread is on, for a moment, scrolled to.
 */

interface Bridge {
  readonly on: (event: string, listener: (data: unknown) => void) => () => void;
  readonly call: (method: string, params?: unknown) => Promise<unknown>;
}

/** What a pick answers: enough to find the element in the page and in its source. */
interface Picked {
  readonly selector: string;
  readonly text: string;
  readonly tag: string;
}

/** How long a revealed element stays outlined. */
const OUTLINE_MS = 2500;

/** A selector for `el`: its id when unique, else its path of tags and places from one. */
function selectorOf(el: Element): string {
  const steps: string[] = [];
  for (let node: Element | null = el; node && node !== document.documentElement;) {
    if (node.id && document.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
      steps.unshift(`#${CSS.escape(node.id)}`);
      break;
    }
    const tag = node.tagName.toLowerCase();
    const parent: Element | null = node.parentElement;
    if (!parent || tag === 'body') {
      steps.unshift(tag);
      break;
    }
    const same = [...parent.children].filter((each) => each.tagName === node!.tagName);
    steps.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag);
    node = parent;
  }
  return steps.join(' > ');
}

function describeElement(el: Element): Picked {
  const html = el.outerHTML;
  const end = html.indexOf('>');
  return {
    selector: selectorOf(el).slice(0, 500),
    text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
    tag: (end < 0 ? html : html.slice(0, end + 1)).slice(0, 500),
  };
}

/** The element `selector` names, or null for none or a selector that isn't one. */
function find(selector: string): Element | null {
  try {
    return document.querySelector(selector);
  } catch {
    return null;
  }
}

export function installPicker(bridge: Bridge): void {
  let box: HTMLDivElement | null = null;
  let fade = 0;
  const outline = (el: Element | null) => {
    if (!box) {
      box = document.createElement('div');
      box.setAttribute('data-penmoss', 'outline');
      Object.assign(box.style, {
        position: 'fixed',
        pointerEvents: 'none',
        zIndex: '2147483647',
        outline: '2px solid var(--pm-accent, #2f7d4c)',
        outlineOffset: '1px',
        background: 'color-mix(in srgb, var(--pm-accent, #2f7d4c) 12%, transparent)',
      });
    }
    if (!el || el === box) {
      box.remove();
      return;
    }
    const rect = el.getBoundingClientRect();
    Object.assign(box.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    document.body.append(box);
  };
  const at = (event: { clientX: number; clientY: number }) => {
    const el = document.elementFromPoint(event.clientX, event.clientY);
    return el && el !== document.documentElement && el !== box ? el : null;
  };
  let stop: (() => void) | null = null;
  bridge.on('page.pick', () => {
    stop?.();
    window.clearTimeout(fade);
    const move = (event: PointerEvent) => outline(at(event));
    const answer = (picked: Picked | null) => {
      stop?.();
      void bestEffort(bridge.call('page.picked', picked));
    };
    const click = (event: MouseEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const el = at(event);
      answer(el ? describeElement(el) : null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      answer(null);
    };
    const cursor = document.documentElement.style.cursor;
    window.addEventListener('pointermove', move, true);
    window.addEventListener('click', click, true);
    window.addEventListener('keydown', key, true);
    document.documentElement.style.cursor = 'crosshair';
    stop = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('click', click, true);
      window.removeEventListener('keydown', key, true);
      document.documentElement.style.cursor = cursor;
      outline(null);
      stop = null;
    };
  });
  bridge.on('page.unpick', () => stop?.());
  bridge.on('page.outline', (data) => {
    const selector = (data as { selector?: unknown } | null)?.selector;
    if (typeof selector !== 'string') return;
    const el = find(selector);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    outline(el);
    window.clearTimeout(fade);
    fade = window.setTimeout(() => outline(null), OUTLINE_MS);
  });
}
