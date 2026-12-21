/**
 * Pages viewer controller (PEN-297 T6, PEN-334, PEN-410): separated from Vite CSS entry
 * (`viewer.ts`) so contract tests can drive it directly against real `itemApi()`/`commentsApi()`.
 */
import type { PenmossFrame } from '@penmoss/core/plugin-api';
import { el } from './ui';
import { bestEffort } from '@penmoss/core/best-effort';

interface Problem {
  readonly kind: 'error' | 'refused';
  readonly message: string;
  readonly directive?: string;
}

const RELOAD_MS = 400;
/** A `"width": "desktop"` page is drawn this wide and scaled to fit. */
const DESKTOP_PX = 1280;
/** The problems the strip lists, newest last. */
const MAX_PROBLEMS = 20;

export async function startViewer(penmoss: PenmossFrame, doc: Document = document): Promise<void> {
  const stage = doc.getElementById('stage')!;
  const strip = doc.getElementById('problems')!;
  const pickButton = doc.getElementById('pick') as HTMLButtonElement;

  let shown: HTMLIFrameElement | null = null;
  let scroll: { x: number; y: number } | null = null;
  let pendingFragment: string | null = null;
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
        el(
          'span',
          { 'data-testid': 'page-picking' },
          'Choose an element on the page to comment on.',
        ),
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
      const fragment = pendingFragment;
      pendingFragment = null;
      ({ url, network } = (await penmoss.call('frames.page', {
        ...(scroll && !fragment ? { scroll } : {}),
        ...(fragment ? { fragment } : {}),
      })) as {
        url: string;
        network?: readonly string[];
      });
      reaches = network ?? [];
    } catch (error) {
      problems = [
        { kind: 'error', message: error instanceof Error ? error.message : String(error) },
      ];
      drawProblems();
      return;
    }
    if (run !== showing) return;
    problems = [];
    drawProblems();
    const frame = el('iframe', {
      sandbox: 'allow-scripts allow-forms',
      // Fullscreen is delegated (PEN-359): a video's button, or requestFullscreen() after a click.
      allow: 'fullscreen',
      allowfullscreen: '',
      title: penmoss.context?.item?.title ?? 'Page',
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

  let timer: ReturnType<typeof setTimeout> | undefined;
  function reloadSoon(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void show(), RELOAD_MS);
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
  penmoss.on('item.fragment', (data) => {
    const fragment = (data as { fragment?: unknown } | null)?.fragment;
    if (typeof fragment !== 'string' || !fragment) return;
    if (shown) void penmoss.call('frames.fragment', { fragment });
    else pendingFragment = fragment;
  });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fit).observe(stage);

  /**
   * Comment on an Element (PEN-297 T8): the page outlines what the pointer is over, a click or a
   * tap picks it, and the app's Comments opens on it. Esc or Cancel stops.
   */
  async function commentOnElement(): Promise<void> {
    if (picking) return;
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
    if (picking) void bestEffort(penmoss.call('frames.unpick'));
  };
  pickButton.addEventListener('click', () => (picking ? stopPicking() : void commentOnElement()));
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && picking) stopPicking();
  });
  penmoss.on('command', (data) => {
    if ((data as { id?: unknown }).id === 'comment-element') void commentOnElement();
  });

  /** A thread picked in the app's Comments: its element outlined on the page. */
  penmoss.on('comments.show', (data) => {
    const selector = (data as { place?: { element?: { selector?: unknown } } }).place?.element
      ?.selector;
    if (typeof selector === 'string') {
      void bestEffort(penmoss.call('frames.outline', { selector }));
    }
  });

  /** Comment on an Element shows only where the page may be commented on. */
  async function canComment(): Promise<void> {
    await bestEffort(async () => {
      await penmoss.call('comments.list');
      pickButton.hidden = false;
    });
  }
  // Its files changed (an agent, the page's folder, another device): it opens again. Its own data
  // (`penmoss.storage`, penmoss-data.json) is the page's to read, not a reason to reload it.
  penmoss.on('item.files', (data) => {
    const paths = (data as { paths?: unknown }).paths;
    if (Array.isArray(paths) && paths.every((path) => path === 'penmoss-data.json')) return;
    reloadSoon();
  });

  drawProblems();
  await show();
  await canComment();
  doc.body.dataset['ready'] = 'yes';
}
