/**
 * Pages' viewer (PEN-297 T6): the page itself, in a page frame of its own that runs its files,
 * beside its Source. The app's bar says which to show (`item.view`: Preview, Side by Side or
 * Source). The preview opens again 400 ms after the files stop changing, where it was scrolled,
 * and a strip under it lists the page's errors and refused requests.
 */
import type { ShownThread } from './comments';
import type { FileEvent } from './live';
import { Source } from './source';
import { el } from './ui';
import './viewer.css';

interface Penmoss {
  call(method: string, params?: unknown): Promise<unknown>;
  on(event: string, listener: (data: unknown) => void): () => void;
  readonly context: { readonly item?: { readonly title: string } };
}

interface Problem {
  readonly kind: 'error' | 'refused';
  readonly message: string;
  readonly directive?: string;
}

const penmoss = (window as unknown as { penmoss: Penmoss }).penmoss;
const RELOAD_MS = 400;
/** A `"width": "desktop"` page is drawn this wide and scaled to fit. */
const DESKTOP_PX = 1280;
/** The problems the strip lists, newest last. */
const MAX_PROBLEMS = 20;

const root = document.getElementById('pages')!;
const stage = document.getElementById('stage')!;
const strip = document.getElementById('problems')!;
const pickButton = document.getElementById('pick') as HTMLButtonElement;

let shown: HTMLIFrameElement | null = null;
let scroll: { x: number; y: number } | null = null;
let desktop = false;
let problems: Problem[] = [];
/** The sites the page shown may reach (PEN-297 T7); none: sealed. */
let reaches: readonly string[] = [];
/** Comment on an Element is waiting for a click on the page (PEN-297 T8). */
let picking = false;

function drawProblems(): void {
  pickButton.textContent = picking ? 'Cancel' : 'Comment on an Element';
  if (picking) {
    strip.replaceChildren(
      el('span', { 'data-testid': 'page-picking' }, 'Choose an element on the page to comment on.'),
    );
    return;
  }
  if (problems.length === 0) {
    const access = reaches.length ? `Reaches ${reaches.join(', ')}` : 'Sealed';
    strip.replaceChildren(el('span', { class: 'quiet' }, `${access} · No Problems`));
    return;
  }
  const errors = problems.filter((each) => each.kind === 'error').length;
  const refused = problems.length - errors;
  const counts = [
    errors ? `${errors} ${errors === 1 ? 'Error' : 'Errors'}` : '',
    refused ? `${refused} Refused ${refused === 1 ? 'Request' : 'Requests'}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const list = el('ul', { class: 'problem-list' });
  for (const each of problems.slice(-5)) {
    list.append(
      el(
        'li',
        { class: each.kind, 'data-testid': 'page-problem' },
        each.kind === 'refused'
          ? `Refused: ${each.message || 'a request'}${each.directive ? ` (${each.directive})` : ''}`
          : each.message,
      ),
    );
  }
  strip.replaceChildren(el('b', { class: 'count' }, counts), list);
}

async function readDesktop(): Promise<boolean> {
  try {
    const text = (await penmoss.call('item.files.read', { path: 'page.json' })) as string;
    return (JSON.parse(text) as { width?: unknown }).width === 'desktop';
  } catch {
    return false;
  }
}

/** Scales a desktop-wide page to the stage's width. */
function fit(): void {
  if (!shown) return;
  if (!desktop) {
    shown.style.width = '100%';
    shown.style.height = '100%';
    shown.style.transform = '';
    return;
  }
  const scale = Math.min(1, stage.clientWidth / DESKTOP_PX);
  shown.style.width = `${DESKTOP_PX}px`;
  shown.style.height = `${stage.clientHeight / scale}px`;
  shown.style.transform = `scale(${scale})`;
}

let showing = 0;

/** Opens the page in a new frame, then lets the old one go, so it never blanks. */
async function show(): Promise<void> {
  const run = ++showing;
  desktop = await readDesktop();
  let url: string;
  try {
    let network: readonly string[] | undefined;
    ({ url, network } = (await penmoss.call('frames.page', scroll ? { scroll } : {})) as {
      url: string;
      network?: readonly string[];
    });
    reaches = network ?? [];
  } catch (error) {
    problems = [{ kind: 'error', message: error instanceof Error ? error.message : String(error) }];
    drawProblems();
    return;
  }
  if (run !== showing) return;
  problems = [];
  drawProblems();
  const frame = el('iframe', {
    sandbox: 'allow-scripts allow-forms',
    title: penmoss.context.item?.title ?? 'Page',
    class: 'page-frame',
    'data-testid': 'page-frame',
  });
  frame.src = url;
  frame.style.visibility = 'hidden';
  stage.append(frame);
  const old = shown;
  shown = frame;
  fit();
  const reveal = () => {
    frame.style.visibility = '';
    old?.remove();
  };
  frame.addEventListener('load', reveal, { once: true });
  // A page that never finishes loading still replaces the old one.
  setTimeout(reveal, 1500);
}

let timer = 0;
function reloadSoon(): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => void show(), RELOAD_MS);
}

penmoss.on('page.problem', (data) => {
  problems = [...problems, data as Problem].slice(-MAX_PROBLEMS);
  drawProblems();
});
// What it may reach changed (Page Permissions…, PEN-297 T7): its CSP is set as it starts.
penmoss.on('page.reload', () => reloadSoon());
penmoss.on('page.scroll', (data) => {
  scroll = data as { x: number; y: number };
});
penmoss.on('item.view', (data) => {
  const view = (data as { view?: unknown }).view;
  if (view === 'preview' || view === 'source' || view === 'both') {
    root.dataset['view'] = view;
    requestAnimationFrame(fit);
  }
});
new ResizeObserver(fit).observe(stage);

const source = new Source(document.getElementById('source')!, penmoss, reloadSoon);

/**
 * Comment on an Element (PEN-297 T8): the page outlines what the pointer is over, a click or a
 * tap picks it, and the app's Comments opens on it. Esc or Cancel stops.
 */
async function commentOnElement(): Promise<void> {
  if (picking) return;
  if (root.dataset['view'] === 'source') {
    void penmoss.call('ui.toast', { text: 'Show the Preview to choose an element.' });
    return;
  }
  picking = true;
  drawProblems();
  try {
    const picked = (await penmoss.call('frames.pick')) as {
      selector: string;
      text: string;
      tag: string;
      file: string;
    } | null;
    if (picked) {
      const { file, ...element } = picked;
      await penmoss.call('comments.compose', { file, element });
    }
  } catch (error) {
    void penmoss.call('ui.toast', {
      text: error instanceof Error ? error.message : String(error),
      tone: 'error',
    });
  } finally {
    picking = false;
    drawProblems();
  }
}
const stopPicking = () => {
  if (picking) void penmoss.call('frames.unpick').catch(() => undefined);
};
pickButton.addEventListener('click', () => (picking ? stopPicking() : void commentOnElement()));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && picking) stopPicking();
});
penmoss.on('command', (data) => {
  if ((data as { id?: unknown }).id === 'comment-element') void commentOnElement();
});

/** A thread picked in the app's Comments: its lines in Source, its element outlined. */
penmoss.on('comments.show', (data) => {
  const { place } = data as { place: ShownThread['place'] };
  if (!place) return;
  if (place.element && root.dataset['view'] !== 'source') {
    void penmoss
      .call('frames.outline', { selector: place.element.selector })
      .catch(() => undefined);
  }
  if (place.lines && (root.dataset['view'] !== 'preview' || !place.element)) {
    void source.reveal(place.file, place.lines);
  }
});

/** The item's threads, for Source's markers; none, and no Comment, without the permission. */
async function readThreads(): Promise<void> {
  try {
    source.setThreads((await penmoss.call('comments.list')) as ShownThread[]);
    pickButton.hidden = false;
  } catch {
    // Not allowed to comment here.
  }
}
penmoss.on('comments', (data) => source.setThreads(data as ShownThread[]));
penmoss.on('item.file.changed', (data) => source.heard(data as FileEvent));
penmoss.on('item.files', () => {
  void source.refresh();
  reloadSoon();
});

drawProblems();
await Promise.all([show(), source.refresh()]);
await readThreads();
document.body.dataset['ready'] = 'yes';
