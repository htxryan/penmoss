/**
 * Browser extension Options page (PEN-254 T1, PEN-255 T2).
 *
 * Uses Penmoss's real Settings primitives (`GroupHead`, `SettingRow`, `ConfirmDialog`) with
 * groups for Backend (relay sign-in/sign-out in T2, Mac native host in T3), Notes (T4), New Tab
 * (T6) and Keyboard Shortcuts.
 */
import { Select } from '@penmoss/ui/controls/Select';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { record } from '../analytics';
import { GroupHead, SettingRow, Switch } from '../settings/kit';
import { ConfirmDialog } from '../shell';
import {
  OPEN_NOTES_IN_OPTIONS,
  useExtensionKeys,
  useJournalNewTab,
  useOpenNotesIn,
  type OpenNotesIn,
} from './prefs';
import { currentExtensionBackend } from './start';
import './extension-options.css';

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function ExtensionOptions() {
  const headingId = useId();
  const relayInputId = useId();
  const openInId = useId();
  const newTabId = useId();
  const backend = currentExtensionBackend();
  const [openNotesIn, setOpenNotesIn] = useOpenNotesIn();
  const [journalNewTab, setJournalNewTab] = useJournalNewTab();
  const keys = useExtensionKeys();
  const [, setTick] = useState(0);
  const [relayInput, setRelayInput] = useState(backend.relayUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [askingSignOut, setAskingSignOut] = useState(false);

  useEffect(() => {
    record('screen', 'extension-options');
    const unsub = backend.onChange?.(() => setTick((t) => t + 1));
    return () => {
      unsub?.();
    };
  }, [backend]);

  const handleSignIn = async (event: FormEvent) => {
    event.preventDefault();
    if (!backend.signInRelay) return;
    setError(null);
    setBusy(true);
    try {
      const result = await backend.signInRelay(relayInput);
      if (!result.ok) {
        setError(result.error);
      } else {
        setRelayInput(result.status.relayUrl ?? relayInput);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (!backend.signOutRelay) return;
    setAskingSignOut(false);
    setError(null);
    setBusy(true);
    try {
      await backend.signOutRelay();
    } finally {
      setBusy(false);
    }
  };

  const relaySignedIn = Boolean(backend.relayUrl && backend.login);

  return (
    <main className="ext-options" data-testid="extension-options">
      <section className="settings-section" aria-labelledby={headingId}>
        <div className="settings-head">
          <div className="settings-head-row">
            <h1 id={headingId} className="settings-head-title" data-testid="settings-title">
              Browser Extension
            </h1>
          </div>
          <p className="settings-head-intro" data-testid="extension-status-label">
            {backend.label}
          </p>
        </div>

        <GroupHead id={`${headingId}-backend`} scope>
          Backend
        </GroupHead>
        <div className="settings-group" aria-labelledby={`${headingId}-backend`}>
          <SettingRow
            setting="extension-backend"
            label="Connection"
            help={
              backend.kind === 'mac' && backend.macVersion
                ? `${backend.label} · Penmoss ${backend.macVersion}`
                : backend.label
            }
            testId="extension-connection-row"
          />
          {relaySignedIn ? (
            <SettingRow
              setting="extension-relay"
              label={hostOf(backend.relayUrl!)}
              help={`Signed in as ${backend.login} · Used when your Mac isn’t around`}
              testId="extension-relay-signed-in"
            >
              <button
                type="button"
                className="btn quiet"
                data-ui="item"
                data-event="extension.options.relay.sign-out"
                data-testid="extension-relay-sign-out"
                disabled={busy}
                onClick={() => setAskingSignOut(true)}
              >
                Sign Out…
              </button>
            </SettingRow>
          ) : (
            <SettingRow
              setting="extension-relay"
              label="Your Relay"
              labelFor={relayInputId}
              help="Reach your notebooks when your Mac isn’t around."
              extra={
                error ? (
                  <span className="ext-error" role="alert" data-testid="extension-relay-error">
                    {error}
                  </span>
                ) : null
              }
            >
              <form className="ext-relay-form" onSubmit={(event) => void handleSignIn(event)}>
                <input
                  id={relayInputId}
                  type="url"
                  className="input ext-relay-input"
                  placeholder="https://mcp.penmoss.app"
                  value={relayInput}
                  disabled={busy}
                  data-testid="extension-relay-url"
                  onChange={(event) => setRelayInput(event.target.value)}
                />
                <button
                  type="submit"
                  className="btn primary"
                  data-ui="item"
                  data-event="extension.options.relay.sign-in"
                  data-testid="extension-relay-sign-in"
                  disabled={busy}
                >
                  Sign In to Your Relay…
                </button>
              </form>
            </SettingRow>
          )}
        </div>

        <GroupHead id={`${headingId}-notes`} scope>
          Notes
        </GroupHead>
        <div className="settings-group" aria-labelledby={`${headingId}-notes`}>
          <SettingRow
            setting="extension-open-in"
            label="Open Notes In"
            labelFor={openInId}
            help="Where Open in Penmoss opens a note from the side panel or popup."
          >
            <Select
              id={openInId}
              value={openNotesIn}
              data-event="extension.options.open-in"
              data-testid="extension-open-in"
              onChange={(event) => setOpenNotesIn(event.target.value as OpenNotesIn)}
            >
              {OPEN_NOTES_IN_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </SettingRow>
        </div>

        <GroupHead id={`${headingId}-newtab`} scope>
          New Tab
        </GroupHead>
        <div className="settings-group" aria-labelledby={`${headingId}-newtab`}>
          <SettingRow
            setting="extension-new-tab"
            label="Journal as New Tab"
            labelFor={newTabId}
            help="Show Today’s Note and Quick Access in each new browser tab. Off by default."
          >
            <Switch
              id={newTabId}
              checked={journalNewTab}
              data-event="extension.options.new-tab"
              data-testid="extension-journal-new-tab"
              onChange={(event) => setJournalNewTab(event.target.checked)}
            />
          </SettingRow>
        </div>

        <GroupHead id={`${headingId}-shortcuts`} scope>
          Keyboard Shortcuts
        </GroupHead>
        <div className="settings-group" aria-labelledby={`${headingId}-shortcuts`}>
          <SettingRow setting="extension-shortcut-panel" label="Open Side Panel">
            <BrowserKeys keys={keys['open-panel']} />
          </SettingRow>
          <SettingRow setting="extension-shortcut-popup" label="Quick Capture">
            <BrowserKeys keys={keys._execute_action} />
          </SettingRow>
          <SettingRow setting="extension-shortcut-clip" label="Clip This Page">
            <BrowserKeys keys={keys['clip-page']} />
          </SettingRow>
        </div>
      </section>

      {askingSignOut ? (
        <ConfirmDialog
          title="Sign Out of Your Relay?"
          testId="extension-relay-sign-out-confirm"
          onCancel={() => setAskingSignOut(false)}
          onSubmit={() => void handleSignOut()}
        >
          <p>
            This browser extension will forget its relay session and stop syncing through{' '}
            {backend.relayUrl ? hostOf(backend.relayUrl) : 'your relay'}. Your notes stay in their
            repositories and on your other devices.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="extension.options.relay.sign-out.cancel"
              onClick={() => setAskingSignOut(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger-fill"
              data-ui="submit"
              data-event="extension.options.relay.sign-out.confirm"
            >
              Sign Out
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
    </main>
  );
}

/** A command's keys as the browser writes them (“⌥⇧P”, “Alt+Shift+K”), drawn as the app's are. */
function BrowserKeys({ keys }: { readonly keys: string }) {
  if (keys === 'Not Set') return <span className="muted">{keys}</span>;
  const parts = keys.includes('+') ? keys.split('+') : [...keys];
  return (
    <span className="keys">
      {parts.map((part, index) => (
        <kbd key={index}>{part}</kbd>
      ))}
    </span>
  );
}
