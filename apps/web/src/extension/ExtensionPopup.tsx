/**
 * Browser extension Quick Capture popup (PEN-257 T4, A1911).
 *
 * Reuses the real `CaptureForm` for a blank Inbox note or today's note with notebook choice,
 * flushes the local store immediately on save so commits reach the backend even if the popup
 * closes right away, and offers Open Side Panel and Options shortcuts.
 */
import { Icon } from '@penmoss/ui/icons';
import { useCallback, useEffect, useState } from 'react';
import { record } from '../analytics/record';
import { CaptureForm } from '../capture/CaptureForm';
import type { SavedCapture } from '../capture/save';
import { desktop } from '../desktop/bridge';
import { useSourcesRegistry } from '../sources/hooks';
import {
  openExtensionPage,
  openExtensionSidePanel,
  openNoteInPreferredHost,
  useOpenNotesIn,
} from './prefs';
import { currentExtensionBackend } from './start';
import './extension-panel.css';

export function ExtensionPopup() {
  const sources = useSourcesRegistry();
  const backend = currentExtensionBackend();
  const [openNotesIn] = useOpenNotesIn();
  const [saved, setSaved] = useState<SavedCapture | null>(null);
  const [focusKey, setFocusKey] = useState(0);

  useEffect(() => {
    record('screen', 'extension-popup');
  }, []);

  const handleSaved = useCallback(
    (result: SavedCapture) => {
      setSaved(result);
      void sources.store('flush');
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
        <h1 className="ext-popup-title">Quick Capture</h1>
        <div className="ext-popup-head-actions">
          <button
            type="button"
            className="btn quiet"
            data-ui="item"
            data-event="extension.popup.open-panel"
            data-testid="extension-popup-open-panel"
            onClick={() => void openExtensionSidePanel()}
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
        {saved ? (
          <div className="ext-popup-saved" role="status" data-testid="extension-popup-saved">
            <p>{saved.destination === 'daily' ? 'Added to Today’s Note.' : 'Saved to Inbox.'}</p>
            <div className="ext-popup-saved-actions">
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
              <button
                type="button"
                className="btn quiet"
                data-ui="item"
                data-event="extension.popup.new-capture"
                data-testid="extension-popup-new-capture"
                onClick={() => {
                  setSaved(null);
                  setFocusKey((k) => k + 1);
                }}
              >
                New Capture
              </button>
            </div>
          </div>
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
