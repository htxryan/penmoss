/**
 * Browser extension Quick Capture & Clip popup (PEN-257 T4, PEN-258 T5, A1911, A1912).
 *
 * Reuses the real `CaptureForm` for Quick Capture and `ExtensionClip` for Clip This Page /
 * right-click menu actions. Starts in Clip mode when opened via `?clip=1`, ⌥⇧S, or a right-click
 * menu action, and flushes IndexedDB immediately on save so commits reach the backend right away.
 */
import { Icon } from '@penmoss/ui/icons';
import { useCallback, useEffect, useState } from 'react';
import { record } from '../analytics';
import { CaptureForm, type SavedCapture } from '../capture';
import { desktop } from '@penmoss/host-api';
import {
  sendExtensionMessage,
  type ExtensionRuntimeLike,
} from '@penmoss/host-api/extension-messages';
import { useSourcesRegistry } from '../sources';
import { ExtensionClip, type PendingClipPayload } from './ExtensionClip';
import {
  currentWindowId,
  openExtensionPage,
  openExtensionSidePanel,
  openNoteInPreferredHost,
  useOpenNotesIn,
} from './prefs';
import { currentExtensionBackend } from './start';
import { ExtensionLoading } from './ExtensionEmpty';
import './extension-panel.css';

type PopupMode = 'capture' | 'clip';

async function takePendingClip(): Promise<PendingClipPayload | null> {
  const g = globalThis as {
    chrome?: { runtime?: Partial<ExtensionRuntimeLike> };
    browser?: { runtime?: Partial<ExtensionRuntimeLike> };
  };
  const runtime = g.browser?.runtime ?? g.chrome?.runtime;
  if (!runtime?.sendMessage) return null;
  const raw = await sendExtensionMessage(
    runtime as ExtensionRuntimeLike,
    'penmoss:clip:takePending',
  ).catch(() => null);
  return raw && typeof raw === 'object' ? raw : null;
}

export function ExtensionPopup() {
  const sources = useSourcesRegistry();
  const backend = currentExtensionBackend();
  const [openNotesIn] = useOpenNotesIn();
  const [mode, setMode] = useState<PopupMode>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('clip') === '1' ? 'clip' : 'capture';
  });
  const [pendingClip, setPendingClip] = useState<PendingClipPayload | null>(null);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState<SavedCapture | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [windowId, setWindowId] = useState<number | null>(null);

  useEffect(() => {
    record('screen', 'extension-popup');
    let alive = true;
    void currentWindowId().then((id) => {
      if (alive) setWindowId(id);
    });
    void takePendingClip().then((pending) => {
      if (!alive) return;
      if (pending) {
        setPendingClip(pending);
        setMode('clip');
      }
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const handleSaved = useCallback(
    (result: SavedCapture) => {
      setSaved(result);
      void sources.store('close');
    },
    [sources],
  );

  const handleOpenSaved = useCallback(() => {
    if (!saved) return;
    void openNoteInPreferredHost({
      noteId: saved.noteId,
      backend,
      preference: openNotesIn,
    });
  }, [saved, backend, openNotesIn]);

  return (
    <main className="ext-popup" data-testid="extension-popup">
      <header className="ext-popup-head">
        <div className="ext-popup-modes">
          <button
            type="button"
            className="ext-panel-tab"
            aria-pressed={mode === 'capture'}
            data-ui="item"
            data-event="extension.popup.mode.capture"
            data-testid="extension-popup-mode-capture"
            onClick={() => {
              setSaved(null);
              setPendingClip(null);
              setMode('capture');
            }}
          >
            Quick Capture
          </button>
          <button
            type="button"
            className="ext-panel-tab"
            aria-pressed={mode === 'clip'}
            data-ui="item"
            data-event="extension.popup.mode.clip"
            data-testid="extension-popup-mode-clip"
            onClick={() => {
              setSaved(null);
              setPendingClip(null);
              setMode('clip');
            }}
          >
            Clip This Page
          </button>
        </div>
        <div className="ext-popup-head-actions">
          <button
            type="button"
            className="btn quiet"
            data-ui="item"
            data-event="extension.popup.open-panel"
            data-testid="extension-popup-open-panel"
            onClick={() =>
              void openExtensionSidePanel(windowId).then((opened) => {
                if (opened) window.close();
              })
            }
          >
            Side Panel
          </button>
          <button
            type="button"
            className="btn quiet icon-btn"
            aria-label="Options"
            title="Options"
            data-ui="item"
            data-event="extension.popup.options"
            data-testid="extension-popup-options"
            onClick={() => openExtensionPage('options.html')}
          >
            <Icon name="settings" size={16} />
          </button>
        </div>
      </header>

      <div className="ext-popup-body">
        {!ready ? (
          <ExtensionLoading>Loading…</ExtensionLoading>
        ) : saved ? (
          <div className="ext-popup-saved" role="status" data-testid="extension-popup-saved">
            <p>{saved.destination === 'daily' ? 'Added to Today’s Note.' : 'Saved to Inbox.'}</p>
            <div className="ext-popup-saved-actions">
              <button
                type="button"
                className="btn quiet"
                data-ui="item"
                data-event="extension.popup.new-capture"
                data-testid="extension-popup-new-capture"
                onClick={() => {
                  setSaved(null);
                  setPendingClip(null);
                  setMode('capture');
                  setFocusKey((k) => k + 1);
                }}
              >
                New Capture
              </button>
              <button
                type="button"
                className="btn primary"
                data-ui="item"
                data-event="extension.popup.open-saved"
                data-testid="extension-popup-open-saved"
                onClick={handleOpenSaved}
              >
                Open in Penmoss
              </button>
            </div>
          </div>
        ) : mode === 'clip' ? (
          <ExtensionClip initialPending={pendingClip} onSaved={handleSaved} />
        ) : (
          <CaptureForm
            focusKey={focusKey}
            onSaved={handleSaved}
            onCancel={() => window.close()}
            prepare={() => sources.store('flush')}
            clipHost={desktop()?.clip ?? null}
          />
        )}
      </div>
    </main>
  );
}
