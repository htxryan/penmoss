/**
 * Web clips (PEN-213): a capture holding a link, with Save Page Text or Save Screenshot ticked,
 * becomes a new note in Inbox holding the page. The host (the Mac app's main process, or the
 * relay for the browser app) fetches; this page reads the page into the note
 * (`@penmoss/editor/clip`), stores its pictures and the screenshot as attachments, and saves the
 * note as a capture's Inbox note is saved, with a `source` property holding the link.
 *
 * A page that can't be saved throws a `ClipError`: the form says why and offers Save Link Only
 * and Try Again, so the capture is never lost.
 */
import { countBucket, durationBucket } from '@penmoss/core/analytics';
import { ClipError, decodePage, type ClipHost, type ClipReason } from '@penmoss/core/clip';
import { record } from '../analytics/record';
import type { Notes } from '../notes/service';
import type { Workspace } from '../workspace/service';
import type { SavedCapture } from './save';

/** What the form asks for: the capture, its link, and the boxes ticked. */
export interface ClipAsk {
  readonly text: string;
  readonly url: string;
  readonly pageText: boolean;
  readonly screenshot: boolean;
  /** Extension backend used for the clip, when clipped from the browser extension (PEN-258). */
  readonly backend?: 'mac' | 'relay';
}

/** Clips `ask.url` into a new Inbox note; resolves once it is stored on this device. */
export async function clipCapture(
  host: ClipHost,
  notes: Notes,
  workspace: Workspace,
  ask: ClipAsk,
  now: Date = new Date(),
): Promise<SavedCapture> {
  const started = Date.now();
  const asked = {
    text: ask.pageText,
    screenshot: ask.screenshot,
    ...(ask.backend ? { backend: ask.backend } : {}),
  };
  try {
    const result = await clip(host, notes, ask);
    const noteId = await saveClip(notes, workspace, result.note, now);
    record('app', 'clip', {
      result: 'saved',
      ...asked,
      pictures: countBucket(result.pictures),
      took: durationBucket(Date.now() - started),
    });
    return { noteId, destination: 'inbox' };
  } catch (error) {
    const reason: ClipReason = error instanceof ClipError ? error.reason : 'network';
    record('app', 'clip', {
      result: 'failed',
      reason,
      ...asked,
      took: durationBucket(Date.now() - started),
    });
    throw error instanceof ClipError ? error : new ClipError('network');
  }
}

/** Records a capture saved as its link alone, after a clip failed (Save Link Only). */
export function recordLinkOnly(ask: Pick<ClipAsk, 'pageText' | 'screenshot' | 'backend'>): void {
  record('app', 'clip', {
    result: 'link-only',
    text: ask.pageText,
    screenshot: ask.screenshot,
    ...(ask.backend ? { backend: ask.backend } : {}),
  });
}

async function clip(
  host: ClipHost,
  notes: Notes,
  ask: ClipAsk,
): Promise<{ readonly note: import('@penmoss/editor/clip').ClipNote; readonly pictures: number }> {
  const [reader, core] = await Promise.all([
    import('@penmoss/editor/clip'),
    import('@penmoss/core'),
  ]);
  const parser = new DOMParser();
  let read: import('@penmoss/editor/clip').ReadPage | null = null;
  let finalUrl = ask.url;
  let shot: { readonly bytes: Uint8Array; readonly cut: boolean } | null = null;
  if (ask.pageText) {
    const page = await host.page(ask.url);
    if (!page.ok) throw new ClipError(page.reason, page.status);
    finalUrl = page.url;
    read = reader.readPage(decodePage(page.bytes, page.contentType), page.url, parser);
    // A page its scripts draw: read it again as the hidden web view draws it.
    if (!read.html && host.render) {
      const drawn = await host.render(ask.url, { html: true, screenshot: ask.screenshot });
      if (drawn.ok) {
        const again = drawn.html ? reader.readPage(drawn.html, drawn.url, parser) : null;
        if (again?.html) read = again;
        shot = drawn.shot;
      } else if (ask.screenshot) {
        throw new ClipError(drawn.reason, drawn.status);
      }
    }
  }
  if (ask.screenshot && !shot) {
    if (!host.render) throw new ClipError('screenshot');
    const drawn = await host.render(ask.url, { html: false, screenshot: true });
    if (!drawn.ok) throw new ClipError(drawn.reason, drawn.status);
    if (!drawn.shot) throw new ClipError('screenshot');
    shot = drawn.shot;
    if (!ask.pageText) finalUrl = drawn.url;
  }
  // Each picture the store takes; one it doesn't (or the site won't give) is its alt text.
  const stored = new Map<string, string>();
  for (const src of read?.pictures ?? []) {
    const got = await host.picture(src);
    if (!got.ok) continue;
    try {
      stored.set(src, (await notes.attachments.add(new Uint8Array(got.bytes))).path);
    } catch {
      // Not a picture the notebook keeps (an SVG, too large): left out.
    }
  }
  let screenshot: { readonly path: string; readonly cut: boolean } | null = null;
  if (shot) {
    try {
      screenshot = {
        path: (await notes.attachments.add(new Uint8Array(shot.bytes))).path,
        cut: shot.cut,
      };
    } catch {
      throw new ClipError('screenshot');
    }
  }
  const note = reader.composeClip(
    { url: ask.url, finalUrl, text: ask.text, read, stored, screenshot },
    parser,
    core,
  );
  return { note, pictures: stored.size };
}

/** Saves a clip's note in Inbox, as a capture's Inbox note is (save.ts), with its `source`. */
async function saveClip(
  notes: Notes,
  workspace: Workspace,
  note: import('@penmoss/editor/clip').ClipNote,
  now: Date,
): Promise<string> {
  const [capture, properties] = await Promise.all([
    import('@penmoss/model/capture'),
    import('@penmoss/model/properties'),
  ]);
  const noteId = notes.create(now, { title: note.title, focus: false });
  workspace.fileInInbox(noteId);
  await Promise.all([
    notes.editNote(noteId, (doc) => {
      capture.appendMarkdown(doc, note.body, true);
      properties.setProperty(doc, 'source', note.source);
    }),
    workspace.flush(),
  ]);
  return noteId;
}
