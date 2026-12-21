/**
 * Settings → This Browser (PEN-202, A1712), only at a relay's `/app`: the browser and its relay,
 * Keep Notebooks Here (Is This Your Computer?'s answer, which turning off asks about first), the
 * account with Sign Out…, and what needs the Mac app. Rows, switch, header and confirmations are
 * the app's own.
 */
import { useEffect, useId, useState } from 'react';
import { GroupHead, SettingRow, SettingsHeader, Switch } from '../settings/kit';
import { ConfirmDialog } from '../shell';
import { browserLabel } from '@penmoss/core/browser-label';
import { signOut, startKeeping, stopKeeping, thisBrowser } from './this-browser';
import { bestEffort } from '@penmoss/core/best-effort';

interface SignedInExtension {
  readonly id: string;
  readonly extensionId: string;
  readonly label: string;
  readonly createdAt: number;
  readonly lastUsedAt: number;
}

function lastActiveText(timestamp: number): string {
  const date = new Date(timestamp);
  return `Last active ${date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })}`;
}

export function ThisBrowserSettings() {
  const id = useId();
  const browser = thisBrowser();
  const [asking, setAsking] = useState<'stop-keeping' | 'sign-out' | null>(null);
  const [revoking, setRevoking] = useState<SignedInExtension | null>(null);
  const [extensions, setExtensions] = useState<readonly SignedInExtension[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!browser) return;
    let alive = true;
    void bestEffort(
      fetch('/app/extensions', { credentials: 'same-origin' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { ok?: boolean; value?: readonly SignedInExtension[] } | null) => {
          if (alive && data?.ok && Array.isArray(data.value)) setExtensions(data.value);
        }),
    );
    return () => {
      alive = false;
    };
  }, [browser]);

  if (!browser) return null;
  const kept = browser.mode === 'kept';
  const run = (act: () => Promise<void>) => {
    setBusy(true);
    void act().finally(() => setBusy(false));
  };
  const revokeExtension = async (entry: SignedInExtension) => {
    const res = await fetch('/app/extensions/revoke', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        'x-penmoss-csrf': browser.session.csrf,
      },
      body: JSON.stringify({ id: entry.id }),
    });
    if (res.ok) {
      setExtensions((prev) => prev.filter((item) => item.id !== entry.id));
    }
  };
  return (
    <section
      className="settings-section"
      aria-labelledby={`${id}-h`}
      data-testid="this-browser-settings"
    >
      <SettingsHeader
        id={`${id}-h`}
        title="This Browser"
        intro={`${browserLabel(navigator.userAgent, navigator.maxTouchPoints)} · ${window.location.host}`}
      />
      <div className="settings-group">
        <SettingRow
          setting="browser-keep"
          label="Keep Notebooks Here"
          labelFor={`${id}-keep`}
          help="On your own computer, your notebooks open at once next time. Off, Penmoss forgets them when this tab closes and signs you out."
        >
          <Switch
            id={`${id}-keep`}
            checked={kept}
            disabled={busy}
            data-event="settings.this-browser.keep"
            data-testid="browser-keep"
            onChange={(event) =>
              event.target.checked ? run(startKeeping) : setAsking('stop-keeping')
            }
          />
        </SettingRow>
        <SettingRow
          setting="browser-account"
          label={browser.session.login}
          help="Signed in with GitHub · Owner of this relay"
        >
          <button
            type="button"
            className="btn quiet"
            data-ui="item"
            data-event="settings.this-browser.sign-out"
            data-testid="browser-sign-out"
            disabled={busy}
            onClick={() => setAsking('sign-out')}
          >
            Sign Out…
          </button>
        </SettingRow>
      </div>
      <GroupHead id={`${id}-extensions`}>Browser Extensions</GroupHead>
      <div
        className="settings-group"
        aria-labelledby={`${id}-extensions`}
        data-testid="browser-extensions-list"
      >
        {extensions.length === 0 ? (
          <SettingRow
            setting="browser-extensions-empty"
            label="No Browser Extensions"
            help="Sign in from the Penmoss browser extension to reach your notebooks when your Mac isn’t around."
          />
        ) : (
          extensions.map((entry) => (
            <SettingRow
              key={entry.id}
              setting={`browser-extension-${entry.id}`}
              label={entry.label}
              help={lastActiveText(entry.lastUsedAt)}
              testId={`browser-extension-${entry.id}`}
            >
              <button
                type="button"
                className="btn quiet"
                data-ui="item"
                data-event="settings.this-browser.extension.sign-out"
                disabled={busy}
                onClick={() => setRevoking(entry)}
              >
                Sign Out…
              </button>
            </SettingRow>
          ))
        )}
      </div>
      <div className="settings-group">
        <SettingRow
          setting="browser-mac-only"
          label="Only in the Mac App"
          help="Search by meaning, AI Descriptions, Send Feedback, Connect an Agent and the command-line tool need the Mac app. Search by words, comments, History and everything else work here."
        />
      </div>
      {asking === 'stop-keeping' ? (
        <ConfirmDialog
          title="Stop Keeping Notebooks Here?"
          testId="stop-keeping"
          onCancel={() => setAsking(null)}
          onSubmit={() => {
            setAsking(null);
            run(stopKeeping);
          }}
        >
          <p>
            Penmoss saves any edits not yet on GitHub, then forgets your notebooks in this browser.
            From then on it keeps nothing past the tab, and closing it signs you out.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="settings.this-browser.keep.cancel"
              onClick={() => setAsking(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger-fill"
              data-ui="submit"
              data-event="settings.this-browser.keep.stop"
            >
              Stop Keeping
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
      {asking === 'sign-out' ? (
        <ConfirmDialog
          title="Sign Out of This Browser?"
          testId="browser-sign-out-confirm"
          onCancel={() => setAsking(null)}
          onSubmit={() => {
            setAsking(null);
            run(signOut);
          }}
        >
          <p>
            Penmoss saves any edits not yet on GitHub, then forgets your notebooks in this browser.
            They stay in their repositories and on your other devices.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="settings.this-browser.sign-out.cancel"
              onClick={() => setAsking(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger-fill"
              data-ui="submit"
              data-event="settings.this-browser.sign-out.confirm"
            >
              Sign Out
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
      {revoking ? (
        <ConfirmDialog
          title={`Sign Out ${revoking.label}?`}
          testId="browser-extension-sign-out-confirm"
          onCancel={() => setRevoking(null)}
          onSubmit={() => {
            const target = revoking;
            setRevoking(null);
            run(() => revokeExtension(target));
          }}
        >
          <p>
            This browser extension will no longer be able to reach your relay until you sign in
            again.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="settings.this-browser.extension.sign-out.cancel"
              onClick={() => setRevoking(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger-fill"
              data-ui="submit"
              data-event="settings.this-browser.extension.sign-out.confirm"
            >
              Sign Out
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
