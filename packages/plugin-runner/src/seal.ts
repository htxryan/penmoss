/**
 * What a frame's page may not reach, taken away before it runs (PEN-296 T5): WebRTC, which the
 * frame's CSP can't govern (no browser enforces its `webrtc` directive yet), so a plug-in could
 * otherwise reach any host past the network it was allowed. Its globals go from the window; and
 * since a frame of the page's own origin (about:blank, srcdoc, blob:, data:) would be a fresh
 * window with them back, such frames are taken out of the document as they go in, before the code
 * that put them there runs on. A frame that loads a URL (a page frame's runner, which its CSP
 * allows and nothing else) is kept: its page is another origin, sealed in turn, and its window is
 * sealed while it is still the blank one it starts with. The Mac and Android refuse WebRTC in
 * frames as well, in the browser itself.
 */

/** Whether a global is part of WebRTC. */
export const isWebRtc = (name: string): boolean => /^(webkit)?RTC[A-Z]/.test(name);

/** Elements that make a window of their own. */
const FRAMES = 'iframe,frame,object,embed,fencedframe,portal';

/** Takes WebRTC's globals out of `win`. */
function dropWebRtc(win: Window): void {
  for (const name of Object.getOwnPropertyNames(win)) {
    if (!isWebRtc(name)) continue;
    try {
      delete (win as unknown as Record<string, unknown>)[name];
    } catch {
      // Not configurable: it stays, and the browser's own refusal holds.
    }
  }
}

/**
 * Schemes whose frame is a fresh window the plug-in could reach or that runs what it wrote:
 * every other URL loads a page from elsewhere (the web's https runner, the Mac's
 * `penmoss-frame://`), which the frames' CSP limits and which seals itself.
 */
const FRESH = /^(about|blob|data|javascript|filesystem):$/;

/** Whether a frame loads a page from elsewhere, and nothing written in. */
function loadsUrl(frame: Element): boolean {
  if (frame.localName !== 'iframe' && frame.localName !== 'frame') return false;
  if (frame.hasAttribute('srcdoc')) return false;
  const src = frame.getAttribute('src') ?? '';
  if (src.trim() === '') return false;
  try {
    return !FRESH.test(new URL(src, frame.ownerDocument.baseURI).protocol);
  } catch {
    return false;
  }
}

const sealed = new WeakSet<object>();

/** Seals a window the page can reach, once. */
function sealWindow(win: Window | null): void {
  try {
    if (!win || sealed.has(win)) return;
    // Throws for another origin's window: nothing to seal from here.
    void win.document;
    seal(win);
  } catch {
    // Another origin's.
  }
}

/** Takes out every frame of the page's own origin, and seals the windows of the rest. */
function dropFrames(doc: Document): void {
  for (const frame of Array.from(doc.querySelectorAll(FRAMES))) {
    if (!loadsUrl(frame)) frame.remove();
    else sealWindow((frame as HTMLIFrameElement).contentWindow);
  }
  const win = doc.defaultView;
  if (!win) return;
  for (let i = 0; i < win.length; i++) sealWindow(win[i] ?? null);
}

/** Wraps a method so frames are dropped after it, before its caller goes on. */
function after<T extends object>(proto: T | undefined, name: string, doc: () => Document): void {
  if (!proto) return;
  const descriptor = Object.getOwnPropertyDescriptor(proto, name);
  if (descriptor?.value && typeof descriptor.value === 'function') {
    const real = descriptor.value as (...args: unknown[]) => unknown;
    Object.defineProperty(proto, name, {
      ...descriptor,
      value: function (this: unknown, ...args: unknown[]) {
        try {
          return real.apply(this, args);
        } finally {
          dropFrames(doc());
        }
      },
    });
  } else if (descriptor?.set) {
    // The element's own setter, called on each element it is set on.
    const { set } = descriptor as { set: (this: unknown, value: unknown) => void };
    Object.defineProperty(proto, name, {
      ...descriptor,
      set(this: unknown, value: unknown) {
        try {
          set.call(this, value);
        } finally {
          dropFrames(doc());
        }
      },
    });
  }
}

/** Every way a page puts nodes in its document, or changes where a frame goes. */
const INSERTS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Node', ['appendChild', 'insertBefore', 'replaceChild']],
  ['HTMLIFrameElement', ['src', 'srcdoc']],
  ['HTMLFrameElement', ['src']],
  ['Attr', ['value', 'nodeValue', 'textContent']],
  [
    'Element',
    [
      'setAttribute',
      'setAttributeNS',
      'setAttributeNode',
      'setAttributeNodeNS',
      'toggleAttribute',
      'removeAttribute',
      'append',
      'prepend',
      'after',
      'before',
      'replaceWith',
      'replaceChildren',
      'insertAdjacentElement',
      'insertAdjacentHTML',
      'setHTMLUnsafe',
      'moveBefore',
      'innerHTML',
      'outerHTML',
    ],
  ],
  ['ShadowRoot', ['innerHTML', 'setHTMLUnsafe']],
  ['DocumentFragment', ['append', 'prepend', 'replaceChildren']],
  ['Document', ['write', 'writeln', 'append', 'prepend', 'replaceChildren', 'execCommand']],
  ['CharacterData', ['after', 'before', 'replaceWith']],
  ['Range', ['insertNode', 'surroundContents']],
  ['HTMLElement', ['outerText', 'innerText']],
];

/** Seals `win` before its page's code runs: no WebRTC, and no frames of its own. */
export function seal(win: Window): void {
  if (sealed.has(win)) return;
  sealed.add(win);
  dropWebRtc(win);
  const doc = () => win.document;
  const globals = win as unknown as Record<string, { prototype?: object } | undefined>;
  for (const [type, names] of INSERTS) {
    for (const name of names) after(globals[type]?.prototype, name, doc);
  }
  // Anything the list missed (the parser's own frames) goes as soon as it is seen.
  new (win as Window & typeof globalThis).MutationObserver(() => dropFrames(doc())).observe(
    win.document,
    {
      childList: true,
      subtree: true,
    },
  );
}
