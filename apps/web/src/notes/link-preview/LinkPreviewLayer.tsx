/**
 * Hover preview (PEN-369), as Obsidian's Page Preview in its editor: ⌘ (Ctrl elsewhere) held
 * over a link to a note shows that note (or its section) read-only beside the link, with Open; a
 * page shows in its viewer. A footnote reference shows its footnote.
 * One layer for the window: every surface takes part by marking its links (`targets.ts`).
 */
import { sectionOf } from '@penmoss/core/links';
import { isPluginKind } from '@penmoss/model/item';
import { codeBlockRenderers, openWhere, renderBlocks } from '@penmoss/editor';
import { editorSchema } from '@penmoss/editor/schema';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import {
  PREVIEW_HOVER_EVENT,
  PREVIEW_LEAVE_EVENT,
  type PreviewHoverDetail,
} from '@penmoss/ui/link-preview-events';
import { createPortal } from 'react-dom';
import { useTrackedDialog } from '../../analytics';
import { editorPluginServices, useFeatureOn } from '../../plugins';
import { type GitSource, type Sources, SourcesContext } from '../../sources';
import { HoverIntent } from './hover-intent';
import { PagePreview } from './ItemPreview';
import { placePreview, type Placement } from './place';
import { PREVIEW_SELECTOR, previewTargetOf, sameTarget, type PreviewTarget } from './targets';

/** The most of a note the preview draws: its first blocks; the rest is a click away. */
const MAX_BLOCKS = 40;

const inPreview = (node: EventTarget | null) =>
  node instanceof Element && node.closest(PREVIEW_SELECTOR) !== null;

export function LinkPreviewLayer() {
  const sources = useContext(SourcesContext);
  // Hover Previews, a built-in plugin, in the Primary Notebook (PEN-389).
  const on = useFeatureOn('linkPreviews');
  const [shown, setShown] = useState<PreviewTarget | null>(null);
  const intentRef = useRef<HoverIntent<PreviewTarget> | null>(null);

  useEffect(() => {
    if (!on) return;
    const intent = new HoverIntent<PreviewTarget>({
      show: (target) => {
        if (target.element.isConnected) setShown(target);
      },
      hide: () => setShown(null),
      same: sameTarget,
    });
    intentRef.current = intent;
    const onOver = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      if (inPreview(event.target)) {
        intent.hold();
        return;
      }
      const target = previewTargetOf(event.target);
      if (target) intent.enter(target, event.metaKey || event.ctrlKey);
      else if (intent.target) intent.leave();
    };
    // Out of the window, or onto a surface that sends no pointerover (a window's drag region).
    const onOut = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.relatedTarget === null) intent.leave();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Meta' || event.key === 'Control') intent.now();
      else if (event.key === 'Escape' && intent.shown) {
        // The preview goes first; a dialog under it (Search) stays.
        event.preventDefault();
        event.stopPropagation();
        intent.close();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!inPreview(event.target)) intent.close();
    };
    const onScroll = (event: Event) => {
      if (!inPreview(event.target)) intent.close();
    };
    const onBlur = () => intent.close();
    // A canvas's notes (the graph): it marks where the hovered one is drawn.
    const onDrawnHover = (event: Event) => {
      const target = previewTargetOf(event.target);
      const detail = (event as CustomEvent<PreviewHoverDetail | null>).detail;
      if (target) intent.enter(target, detail?.now === true);
    };
    const onDrawnLeave = () => intent.leave();
    document.addEventListener(PREVIEW_HOVER_EVENT, onDrawnHover);
    document.addEventListener(PREVIEW_LEAVE_EVENT, onDrawnLeave);
    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', onBlur);
    return () => {
      intent.close();
      intentRef.current = null;
      document.removeEventListener(PREVIEW_HOVER_EVENT, onDrawnHover);
      document.removeEventListener(PREVIEW_LEAVE_EVENT, onDrawnLeave);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [on]);

  if (!shown) return null;
  return createPortal(
    <LinkPreview
      key={`${shown.kind}:${shown.kind === 'note' ? shown.noteId : shown.number}`}
      target={shown}
      sources={sources}
      onClose={() => intentRef.current?.close()}
    />,
    document.body,
  );
}

/** What a note preview has loaded: its title and kind, then its blocks (null: none to show). */
interface Loaded {
  readonly title: string;
  readonly kind: string;
  readonly content: HTMLElement | null;
  readonly missing: boolean;
}

function LinkPreview({
  target,
  sources,
  onClose,
}: {
  target: PreviewTarget;
  sources: Sources | null;
  onClose: () => void;
}) {
  const dialog = useTrackedDialog('linkPreview');
  const ref = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Placement | null>(null);
  const source = target.kind === 'note' ? (sources?.sourceOfNote(target.noteId) ?? null) : null;
  const loaded = useNoteContent(target, source);

  // The link's own `title` tooltip would cover the preview: off while it shows.
  useEffect(() => {
    const element = target.element;
    const title = element.getAttribute('title');
    if (title) element.removeAttribute('title');
    return () => {
      if (title && !element.hasAttribute('title')) element.setAttribute('title', title);
    };
  }, [target.element]);

  // The content: a note's blocks, or a footnote's text.
  useEffect(() => {
    const host = bodyRef.current;
    if (!host) return;
    if (target.kind === 'footnote') {
      const fragment = target.content();
      if (fragment) host.replaceChildren(fragment);
      else host.replaceChildren();
      return;
    }
    if (loaded?.content) host.replaceChildren(loaded.content);
    else host.replaceChildren();
    return showImages(host, source);
  }, [target, loaded, source]);

  // Beside the link, again whenever its content changes size (a base's rows, a page's frame).
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !target.element.isConnected) return;
    const measure = () => {
      if (!target.element.isConnected) return;
      const anchor = target.element.getBoundingClientRect();
      const size = { width: element.offsetWidth, height: element.scrollHeight };
      const next = placePreview(
        { top: anchor.top, left: anchor.left, width: anchor.width, height: anchor.height },
        size,
        { width: window.innerWidth, height: window.innerHeight },
      );
      setPlace((last) =>
        last &&
        last.left === next.left &&
        last.top === next.top &&
        last.maxHeight === next.maxHeight &&
        last.side === next.side
          ? last
          : next,
      );
    };
    measure();
    const Observer = window.ResizeObserver;
    if (!Observer) return;
    const observer = new Observer(measure);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [target, loaded]);

  const open = (event: MouseEvent) => {
    if (target.kind !== 'note' || !source) return;
    event.preventDefault();
    dialog.done();
    source.directory.open(target.noteId, target.heading, openWhere(event));
    onClose();
  };

  /** A link in the preview opens as the note's would; it never previews again. */
  const onBodyClick = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as Element).closest<HTMLElement>('a, .pm-key-link');
    if (!anchor) return;
    event.preventDefault();
    const noteId = anchor.dataset['noteId'];
    const directory = noteId ? sources?.sourceOfNote(noteId)?.directory : null;
    if (noteId && directory) {
      directory.open(noteId, anchor.dataset['heading'] ?? null, openWhere(event));
    } else if (/^https?:/i.test(anchor.getAttribute('href') ?? '')) {
      window.open(anchor.getAttribute('href')!, '_blank', 'noopener');
    } else return;
    onClose();
  };

  const style: CSSProperties = place
    ? { left: place.left, top: place.top, maxHeight: place.maxHeight }
    : { visibility: 'hidden', left: 0, top: 0 };
  const name =
    target.kind === 'note'
      ? (loaded?.title ?? '') + (target.heading ? ` › ${target.heading}` : '')
      : `Footnote ${target.number}`;
  return (
    <div
      ref={ref}
      className="pm-link-preview"
      role="dialog"
      aria-label={`Preview of ${name}`}
      data-testid="link-preview"
      data-side={place?.side}
      style={style}
    >
      <div className="pm-link-preview-head">
        <span className="pm-link-preview-title" data-testid="link-preview-title">
          {name}
        </span>
        {target.kind === 'note' && source && !loaded?.missing ? (
          <button
            type="button"
            className="btn"
            data-event="link.preview.open"
            data-ui="submit"
            data-testid="link-preview-open"
            onClick={open}
          >
            Open
          </button>
        ) : null}
      </div>
      {target.kind === 'footnote' && target.text !== null ? (
        <p className="pm-link-preview-text">{target.text}</p>
      ) : null}
      {target.kind === 'footnote' && target.text === null && !target.content() ? (
        <p className="pm-link-preview-note">No definition yet.</p>
      ) : null}
      {loaded?.missing ? <p className="pm-link-preview-note">Not on this device yet.</p> : null}
      {target.kind === 'note' &&
      source &&
      loaded &&
      !loaded.missing &&
      isPluginKind(loaded.kind) ? (
        <PagePreview source={source} itemId={target.noteId} kind={loaded.kind} />
      ) : null}
      <div
        ref={bodyRef}
        className="note-body pm-link-preview-body"
        data-testid="link-preview-body"
        onClick={onBodyClick}
      />
    </div>
  );
}

/** A note's title, kind and first blocks (or its section), read from this device. */
function useNoteContent(target: PreviewTarget, source: GitSource | null): Loaded | null {
  const [loaded, setLoaded] = useState<{ key: PreviewTarget; value: Loaded } | null>(null);
  useEffect(() => {
    if (target.kind !== 'note') return;
    let cancelled = false;
    const cleanups: (() => void)[] = [];
    const done = (value: Loaded) => {
      if (!cancelled) setLoaded({ key: target, value });
    };
    const entry = source?.notes.list().find((each) => each.id === target.noteId);
    const title = source?.directory.title(target.noteId) ?? null;
    if (!source || !entry || title === null) {
      done({ title: title ?? 'Note', kind: 'note', content: null, missing: true });
      return;
    }
    const kind = entry.kind ?? 'note';
    if (kind !== 'note') {
      done({ title, kind, content: null, missing: false });
      return;
    }
    void source.directory.body(target.noteId).then((body) => {
      if (cancelled) return;
      const blocks = body ? (sectionOf(body, target.heading) ?? sectionOf(body, null)) : null;
      const content = blocks
        ? renderBlocks(editorSchema(), blocks.slice(0, MAX_BLOCKS), document, {
            links: source.directory,
            embedsAsLinks: true,
            live: {
              codeBlocks: codeBlockRenderers(editorPluginServices(source)),
              onCleanup: (stop) => cleanups.push(stop),
            },
          })
        : null;
      if (content) {
        content.classList.add('ProseMirror');
        for (const box of content.querySelectorAll('input')) box.disabled = true;
      }
      done({ title, kind, content, missing: body === null });
    });
    return () => {
      cancelled = true;
      for (const stop of cleanups) stop();
    };
  }, [target, source]);
  return loaded?.key === target ? loaded.value : null;
}

/** Shows the preview's images from this device's attachments, as the editor does. */
function showImages(host: HTMLElement, source: GitSource | null): () => void {
  const controller = new AbortController();
  const held: string[] = [];
  const attachments = source?.notes.attachments;
  for (const img of host.querySelectorAll<HTMLImageElement>('img[data-src]')) {
    const src = img.dataset['src'] ?? '';
    if (/^https?:/i.test(src)) {
      img.src = src;
      continue;
    }
    if (!attachments) continue;
    void attachments.url(src, controller.signal).then((url) => {
      if (!url) return;
      if (controller.signal.aborted) {
        attachments.release(src);
        return;
      }
      held.push(src);
      img.src = url;
    });
  }
  return () => {
    controller.abort();
    for (const src of held.splice(0)) attachments?.release(src);
  };
}
