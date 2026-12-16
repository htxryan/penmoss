/**
 * Browser extension Clip This Page & right-click menu handler (PEN-258 T5, A1912).
 *
 * Reads the rendered active tab on explicit user action, feeds `clipCapture` (`readPage`,
 * `composeClip`, `saveClip` with `source`), supports synced `Save Page Text` / `Save Screenshot`
 * defaults (A1762), `Selection Only`, Chrome optional `debugger` permission request, all 6
 * right-click menu actions, and failure recovery with `Save Link Only` and `Try Again` (A1763).
 */
import {
  ClipError,
  clipProblem,
  isClipReason,
  type ClipHost,
  type ClipReason,
} from '@penmoss/core/clip';
import { capturePageTextOf, captureScreenshotOf } from '@penmoss/core/settings';
import { Select } from '@penmoss/ui/controls/Select';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { record } from '../analytics/record';
import { clipCapture, recordLinkOnly } from '../capture/clip';
import { captureStart } from '../capture/into';
import { saveCapture, type SavedCapture } from '../capture/save';
import { desktop } from '../desktop/bridge';
import { openPeriodic, today } from '../journal/journal';
import { useNotes } from '../notes/hooks';
import { useSourcesRegistry, useSourcesState } from '../sources/hooks';
import { useWorkspace } from '../workspace/hooks';
import { currentExtensionBackend } from './start';

type ClipActionKind =
  | 'penmoss.save-selection'
  | 'penmoss.add-selection-today'
  | 'penmoss.save-link'
  | 'penmoss.clip-linked-page'
  | 'penmoss.save-picture'
  | 'penmoss.clip-page';

export interface PendingClipPayload {
  readonly kind: ClipActionKind;
  readonly tabId?: number;
  readonly url: string;
  readonly title: string;
  readonly html?: string;
  readonly selection?: string;
  readonly linkUrl?: string;
  readonly srcUrl?: string;
  readonly width?: number;
  readonly height?: number;
  readonly cut?: boolean;
  readonly autoSave?: boolean;
}

interface ExtensionClipRuntime {
  sendMessage(message: unknown): Promise<unknown>;
}

interface ExtensionPermissionsApi {
  contains(perms: { readonly permissions: readonly string[] }): Promise<boolean>;
  request(perms: { readonly permissions: readonly string[] }): Promise<boolean>;
}

function getRuntime(): ExtensionClipRuntime | null {
  const g = globalThis as {
    chrome?: { runtime?: ExtensionClipRuntime };
    browser?: { runtime?: ExtensionClipRuntime };
  };
  return g.browser?.runtime ?? g.chrome?.runtime ?? null;
}

function getPermissions(): ExtensionPermissionsApi | null {
  const g = globalThis as {
    chrome?: { permissions?: ExtensionPermissionsApi };
    browser?: { permissions?: ExtensionPermissionsApi };
  };
  return g.browser?.permissions ?? g.chrome?.permissions ?? null;
}

function isChromeHost(): boolean {
  const g = globalThis as { browser?: unknown; chrome?: unknown };
  return Boolean(g.chrome) && !g.browser;
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function formatBlockquote(selection: string): string {
  return selection
    .trim()
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
}

function makeLinkLine(title: string, url: string): string {
  const cleanTitle = title.trim().replace(/[[\]]/g, '');
  return cleanTitle ? `[${cleanTitle}](${url})` : url;
}

export function ExtensionClip({
  initialPending,
  onSaved,
}: {
  readonly initialPending: PendingClipPayload | null;
  readonly onSaved: (saved: SavedCapture) => void;
}) {
  const sources = useSourcesRegistry();
  const sourcesState = useSourcesState();
  const scopedNotes = useNotes();
  const scopedWorkspace = useWorkspace();
  const backend = currentExtensionBackend();
  const id = useId();

  const places = sourcesState.all.length > 1 ? sourcesState.all : null;
  const [into, setInto] = useState<string | null>(() => captureStart(sourcesState));
  const target = places ? (places.find((place) => place.id === into) ?? null) : null;
  const notes = target?.notes ?? scopedNotes;
  const workspace = target?.workspace ?? scopedWorkspace;

  const [pending, setPending] = useState<PendingClipPayload | null>(initialPending);
  const [loadingTab, setLoadingTab] = useState(
    () => initialPending === null && getRuntime() !== null,
  );
  const [readReason, setReadReason] = useState<ClipReason | null>(() =>
    initialPending === null && getRuntime() === null ? 'network' : null,
  );
  const [noteText, setNoteText] = useState('');
  const [pageText, setPageText] = useState(() => capturePageTextOf(workspace.settings()));
  const [screenshot, setScreenshot] = useState(() => captureScreenshotOf(workspace.settings()));
  const [selectionOnly, setSelectionOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clipFailed, setClipFailed] = useState(false);
  const autoRanRef = useRef(false);

  const backendTag: 'mac' | 'relay' | undefined =
    backend.kind === 'mac' || backend.kind === 'relay' ? backend.kind : undefined;

  useEffect(() => {
    if (initialPending) return;
    const runtime = getRuntime();
    if (!runtime) return;
    let alive = true;
    void runtime
      .sendMessage({ type: 'penmoss:clip:readActiveTab' })
      .then((raw) => {
        if (!alive) return;
        const answer = raw as
          | {
              readonly ok: true;
              readonly snapshot: {
                readonly tabId: number;
                readonly url: string;
                readonly title: string;
                readonly html: string;
                readonly selection: string;
                readonly width: number;
                readonly height: number;
                readonly cut: boolean;
              };
            }
          | { readonly ok: false; readonly reason?: unknown }
          | null;
        if (answer?.ok === true) {
          setPending({
            kind: 'penmoss.clip-page',
            tabId: answer.snapshot.tabId,
            url: answer.snapshot.url,
            title: answer.snapshot.title,
            html: answer.snapshot.html,
            selection: answer.snapshot.selection,
            width: answer.snapshot.width,
            height: answer.snapshot.height,
            cut: answer.snapshot.cut,
          });
          setReadReason(null);
        } else {
          const reason = isClipReason(answer?.reason) ? answer.reason : 'scheme';
          setReadReason(reason);
          setError(clipProblem(reason));
          setClipFailed(true);
        }
      })
      .catch(() => {
        if (!alive) return;
        setReadReason('network');
        setError(clipProblem('network'));
        setClipFailed(true);
      })
      .finally(() => {
        if (alive) setLoadingTab(false);
      });
    return () => {
      alive = false;
    };
  }, [initialPending]);

  const handleToggleScreenshot = async (checked: boolean) => {
    if (checked && isChromeHost()) {
      const runtime = getRuntime();
      const check = (await runtime
        ?.sendMessage({ type: 'penmoss:clip:hasScreenshotPermission' })
        .catch(() => null)) as { readonly granted?: boolean } | null;
      if (!check?.granted) {
        const perms = getPermissions();
        if (perms) {
          const granted = await perms.request({ permissions: ['debugger'] }).catch(() => false);
          if (!granted) {
            setScreenshot(false);
            setError('Allow full-page screenshots in Chrome to save a screenshot of this page.');
            return;
          }
        }
      }
    }
    setError(null);
    setScreenshot(checked);
  };

  const runClipAction = useCallback(
    async (action: PendingClipPayload) => {
      setSaving(true);
      setError(null);
      setClipFailed(false);
      const now = new Date();
      try {
        await sources.store('flush');

        // 1. Add Selection to Today's Note
        if (action.kind === 'penmoss.add-selection-today') {
          const [capture] = await Promise.all([import('@penmoss/model/capture')]);
          const period = today(workspace.settings(), now).toString();
          const noteId = await openPeriodic(notes, workspace, 'daily', period, { navigate: false });
          const link = makeLinkLine(action.title, action.url);
          const md = action.selection ? `${link}\n\n${formatBlockquote(action.selection)}` : link;
          await notes.editNote(noteId, (doc) => {
            capture.appendMarkdown(doc, md, false);
          });
          await sources.store('close');
          record('app', 'clip', {
            result: 'saved',
            text: true,
            screenshot: false,
            ...(backendTag ? { backend: backendTag } : {}),
          });
          onSaved({ noteId, destination: 'daily' });
          return;
        }

        // 2. Save Selection to Penmoss OR Selection Only checkbox
        if (action.kind === 'penmoss.save-selection' || selectionOnly) {
          const [capture, properties] = await Promise.all([
            import('@penmoss/model/capture'),
            import('@penmoss/model/properties'),
          ]);
          const link = makeLinkLine(action.title, action.url);
          const parts = [
            noteText.trim(),
            link,
            action.selection ? formatBlockquote(action.selection) : '',
          ].filter(Boolean);
          const noteId = notes.create(now, {
            title: action.title.trim() || action.url,
            focus: false,
          });
          workspace.fileInInbox(noteId);
          await Promise.all([
            notes.editNote(noteId, (doc) => {
              capture.appendMarkdown(doc, parts.join('\n\n'), true);
              if (action.url) properties.setProperty(doc, 'source', action.url);
            }),
            workspace.flush(),
          ]);
          await sources.store('close');
          record('app', 'clip', {
            result: 'saved',
            text: true,
            screenshot: false,
            ...(backendTag ? { backend: backendTag } : {}),
          });
          onSaved({ noteId, destination: 'inbox' });
          return;
        }

        // 3. Save Link to Penmoss
        if (action.kind === 'penmoss.save-link') {
          const [capture, properties] = await Promise.all([
            import('@penmoss/model/capture'),
            import('@penmoss/model/properties'),
          ]);
          const linkUrl = action.linkUrl || action.url;
          const noteId = notes.create(now, {
            title: action.title.trim() || linkUrl,
            focus: false,
          });
          workspace.fileInInbox(noteId);
          await Promise.all([
            notes.editNote(noteId, (doc) => {
              capture.appendMarkdown(doc, makeLinkLine(action.title, linkUrl), true);
              if (linkUrl) properties.setProperty(doc, 'source', linkUrl);
            }),
            workspace.flush(),
          ]);
          await sources.store('close');
          record('app', 'clip', {
            result: 'saved',
            text: false,
            screenshot: false,
            ...(backendTag ? { backend: backendTag } : {}),
          });
          onSaved({ noteId, destination: 'inbox' });
          return;
        }

        // 4. Save Picture to Penmoss
        if (action.kind === 'penmoss.save-picture') {
          const picUrl = action.srcUrl || action.url;
          const clipHost = desktop()?.clip;
          if (!picUrl || !clipHost) throw new ClipError('network');
          const fetched = await clipHost.picture(picUrl);
          if (!fetched.ok) throw new ClipError(fetched.reason, fetched.status);
          const stored = await notes.attachments.add(new Uint8Array(fetched.bytes));
          const [capture, properties] = await Promise.all([
            import('@penmoss/model/capture'),
            import('@penmoss/model/properties'),
          ]);
          const noteId = notes.create(now, {
            title: action.title.trim() || 'Saved Picture',
            focus: false,
          });
          workspace.fileInInbox(noteId);
          const body = `${action.url ? `${makeLinkLine(action.title, action.url)}\n\n` : ''}![](${stored.path})`;
          await Promise.all([
            notes.editNote(noteId, (doc) => {
              capture.appendMarkdown(doc, body, true);
              if (action.url) properties.setProperty(doc, 'source', action.url);
            }),
            workspace.flush(),
          ]);
          await sources.store('close');
          record('app', 'clip', {
            result: 'saved',
            text: false,
            screenshot: false,
            pictures: '1',
            ...(backendTag ? { backend: backendTag } : {}),
          });
          onSaved({ noteId, destination: 'inbox' });
          return;
        }

        // 5. Clip This Page OR Clip Linked Page via real `clipCapture`
        const runtime = getRuntime();
        const basePicture =
          desktop()?.clip?.picture ??
          (() => Promise.resolve({ ok: false as const, reason: 'network' as const }));

        if (!pageText && !screenshot) {
          const targetUrl = action.linkUrl || action.url;
          const text = [noteText.trim(), targetUrl].filter(Boolean).join('\n\n');
          const saved = await saveCapture(notes, workspace, text, 'inbox', now);
          await sources.store('close');
          recordLinkOnly({
            pageText: false,
            screenshot: false,
            ...(backendTag ? { backend: backendTag } : {}),
          });
          onSaved(saved);
          return;
        }

        const isLinked = action.kind === 'penmoss.clip-linked-page';
        const targetUrl = isLinked ? action.linkUrl || action.url : action.url;

        const host: ClipHost = {
          page: async (url) => {
            if (!isLinked && action.html) {
              return {
                ok: true,
                url: action.url,
                contentType: 'text/html; charset=utf-8',
                bytes: new TextEncoder().encode(action.html),
              };
            }
            if (!runtime) return { ok: false, reason: 'network' };
            const raw = (await runtime
              .sendMessage({ type: 'penmoss:clipLinkedPage', url })
              .catch(() => null)) as
              | {
                  readonly ok: true;
                  readonly url: string;
                  readonly contentType: string | null;
                  readonly base64: string;
                }
              | { readonly ok: false; readonly reason?: unknown; readonly status?: unknown }
              | null;
            if (raw?.ok === true) {
              return {
                ok: true,
                url: raw.url,
                contentType: raw.contentType,
                bytes: base64ToBytes(raw.base64),
              };
            }
            const reason = isClipReason(raw?.reason) ? raw.reason : 'network';
            return typeof raw?.status === 'number'
              ? { ok: false, reason, status: raw.status }
              : { ok: false, reason };
          },
          render: async (_url, want) => {
            if (!want.screenshot) {
              return {
                ok: true,
                url: action.url,
                html: action.html ?? null,
                shot: null,
              };
            }
            if (!runtime) return { ok: false, reason: 'screenshot' };
            const shot = (await runtime
              .sendMessage({
                type: 'penmoss:clip:screenshot',
                ...(action.tabId !== undefined ? { tabId: action.tabId } : {}),
                ...(action.width !== undefined ? { width: action.width } : {}),
                ...(action.height !== undefined ? { height: action.height } : {}),
                ...(action.cut !== undefined ? { cut: action.cut } : {}),
              })
              .catch(() => null)) as
              | { readonly ok: true; readonly base64: string; readonly cut: boolean }
              | { readonly ok: false; readonly reason?: unknown }
              | null;
            if (shot?.ok === true) {
              return {
                ok: true,
                url: action.url,
                html: want.html ? (action.html ?? null) : null,
                shot: { bytes: base64ToBytes(shot.base64), cut: shot.cut },
              };
            }
            return { ok: false, reason: 'screenshot' };
          },
          picture: basePicture,
        };

        const captureText = [noteText.trim(), targetUrl].filter(Boolean).join('\n\n');
        const saved = await clipCapture(
          host,
          notes,
          workspace,
          {
            text: captureText,
            url: targetUrl,
            pageText,
            screenshot: isLinked ? false : screenshot,
            ...(backendTag ? { backend: backendTag } : {}),
          },
          now,
        );
        await sources.store('close');
        onSaved(saved);
      } catch (err) {
        const clipErr = err instanceof ClipError ? err : new ClipError('network');
        setError(clipProblem(clipErr.reason, clipErr.status));
        setClipFailed(true);
      } finally {
        setSaving(false);
      }
    },
    [backendTag, noteText, notes, onSaved, pageText, screenshot, selectionOnly, sources, workspace],
  );

  // Auto-run direct right-click actions (`Save Selection`, `Add Selection to Today`, `Save Link`, `Save Picture`).
  useEffect(() => {
    if (!pending?.autoSave || autoRanRef.current) return;
    autoRanRef.current = true;
    void runClipAction(pending);
  }, [pending, runClipAction]);

  const handleSaveLinkOnly = async () => {
    setSaving(true);
    setError(null);
    try {
      const targetUrl = pending?.linkUrl || pending?.url || '';
      const text = [noteText.trim(), targetUrl || 'Saved link'].filter(Boolean).join('\n\n');
      const saved = await saveCapture(notes, workspace, text, 'inbox', new Date());
      await sources.store('close');
      recordLinkOnly({
        pageText,
        screenshot,
        ...(backendTag ? { backend: backendTag } : {}),
      });
      onSaved(saved);
    } finally {
      setSaving(false);
    }
  };

  if (loadingTab) {
    return (
      <div className="ext-empty" role="status">
        <p>Reading active tab…</p>
      </div>
    );
  }

  const targetUrl = pending?.linkUrl || pending?.url || '';
  const targetTitle = pending?.title || targetUrl || 'Current Page';
  const hasSelection = Boolean(pending?.selection && pending.kind === 'penmoss.clip-page');
  const isLinked = pending?.kind === 'penmoss.clip-linked-page';

  return (
    <div className="ext-clip" data-testid="extension-clip">
      <div className="ext-clip-target">
        <div className="ext-clip-title" data-testid="extension-clip-title">
          {targetTitle}
        </div>
        {targetUrl ? (
          <div className="ext-clip-url" data-testid="extension-clip-url">
            {targetUrl}
          </div>
        ) : null}
      </div>

      <textarea
        className="input ext-clip-note"
        rows={2}
        placeholder="Add a note (optional)…"
        aria-label="Note"
        data-testid="extension-clip-note"
        value={noteText}
        disabled={saving}
        onChange={(event) => setNoteText(event.target.value)}
      />

      {places ? (
        <div className="ext-clip-row">
          <label htmlFor={`${id}-nb`} className="ext-clip-label">
            Notebook
          </label>
          <Select
            id={`${id}-nb`}
            size="small"
            value={into ?? ''}
            data-event="extension.clip.notebook"
            disabled={saving}
            onChange={(event) => setInto(event.target.value)}
          >
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </Select>
        </div>
      ) : null}

      <fieldset className="ext-clip-options">
        <legend className="sr-only">Clip Options</legend>
        {hasSelection ? (
          <label className="ext-clip-check">
            <input
              type="checkbox"
              checked={selectionOnly}
              disabled={saving}
              data-event="extension.clip.toggle-selection"
              data-testid="extension-clip-selection-only"
              onChange={(event) => setSelectionOnly(event.target.checked)}
            />
            <span>Selection Only</span>
          </label>
        ) : null}
        {!selectionOnly ? (
          <>
            <label className="ext-clip-check">
              <input
                type="checkbox"
                checked={pageText}
                disabled={saving}
                data-event="extension.clip.toggle-text"
                data-testid="extension-clip-page-text"
                onChange={(event) => setPageText(event.target.checked)}
              />
              <span>Save Page Text</span>
            </label>
            {!isLinked ? (
              <label className="ext-clip-check">
                <input
                  type="checkbox"
                  checked={screenshot}
                  disabled={saving}
                  data-event="extension.clip.toggle-screenshot"
                  data-testid="extension-clip-screenshot"
                  onChange={(event) => void handleToggleScreenshot(event.target.checked)}
                />
                <span>Save Screenshot</span>
              </label>
            ) : null}
          </>
        ) : null}
      </fieldset>

      {error ? (
        <p className="ext-error" role="alert" data-testid="extension-clip-error">
          {error}
        </p>
      ) : null}

      <div className="ext-clip-actions">
        {clipFailed ? (
          <>
            <button
              type="button"
              className="btn primary"
              disabled={saving}
              data-ui="submit"
              data-event="extension.clip.link-only"
              data-testid="extension-clip-link-only"
              onClick={() => void handleSaveLinkOnly()}
            >
              Save Link Only
            </button>
            {pending && !readReason ? (
              <button
                type="button"
                className="btn quiet"
                disabled={saving}
                data-ui="item"
                data-event="extension.clip.retry"
                data-testid="extension-clip-retry"
                onClick={() => void runClipAction(pending)}
              >
                Try Again
              </button>
            ) : null}
          </>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={saving || !pending}
            data-ui="submit"
            data-event="extension.clip.save"
            data-testid="extension-clip-save"
            onClick={() => {
              if (pending) void runClipAction(pending);
            }}
          >
            {saving ? 'Saving…' : 'Save Clip'}
          </button>
        )}
      </div>
    </div>
  );
}
