/**
 * Settings → Browser Extension (PEN-256 T3, A1910), on this Mac: connects installed Chromium
 * browsers (Chrome, Edge, Brave, Arc, Vivaldi, Opera, Chromium) and Firefox-based browsers
 * (Firefox, Zen, LibreWolf) to Penmoss for Mac via native messaging (`app.penmoss.mac`), and
 * provides links to install the extension.
 */
import { useEffect, useId, useState } from 'react';
import { desktop, type ExtensionHostStatus } from '../desktop/bridge';
import { SettingsHeader } from '../pages/SettingsHeader';
import { GroupHead, SettingRow } from '../pages/settings-rows';
import { ConfirmDialog } from '../shell/ConfirmDialog';

const CHROME_STORE_URL = 'https://penmoss.app/docs/extension/#install';
const FIREFOX_STORE_URL = 'https://penmoss.app/docs/extension/#install';

function browserStateText(browser: ExtensionHostStatus['browsers'][number]): string {
  if (browser.stale) return 'Needs Update';
  if (browser.connected) return 'Connected';
  return 'Not Connected';
}

export function BrowserExtensionSettings() {
  const id = useId();
  const host = desktop()?.extensionHost;
  const [status, setStatus] = useState<ExtensionHostStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [askingDisconnect, setAskingDisconnect] = useState(false);

  useEffect(() => {
    if (!host) return;
    let alive = true;
    void host.status().then((next) => {
      if (alive && next) setStatus(next);
    });
    return () => {
      alive = false;
    };
  }, [host]);

  if (!host) return null;

  const installedBrowsers = status?.browsers.filter((b) => b.installed || b.connected) ?? [];
  const connectedCount = installedBrowsers.filter((b) => b.connected).length;
  const anyStale = status?.wrapperState === 'stale' || installedBrowsers.some((b) => b.stale);

  const handleConnect = async () => {
    setBusy(true);
    try {
      const next = await host.connect();
      if (next) setStatus(next);
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setAskingDisconnect(false);
    setBusy(true);
    try {
      const next = await host.disconnect();
      if (next) setStatus(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="settings-section"
      aria-labelledby={`${id}-h`}
      data-testid="browser-extension-settings"
    >
      <SettingsHeader
        id={`${id}-h`}
        title="Browser Extension"
        intro="Clip web pages and edit your journal from Chrome, Edge, Brave, Arc, Firefox and other browsers on this Mac."
      />

      <GroupHead id={`${id}-connect`} scope>
        This Mac
      </GroupHead>
      <div className="settings-group" aria-labelledby={`${id}-connect`}>
        <SettingRow
          setting="connect-browsers"
          label="Connect Browsers"
          help={
            connectedCount > 0
              ? `Connected to ${connectedCount} ${connectedCount === 1 ? 'browser' : 'browsers'} on this Mac. The extension uses this Mac’s git credentials automatically.`
              : 'Connect Penmoss to every installed Chromium and Firefox browser on this Mac.'
          }
        >
          <div className="settings-row-actions">
            <button
              type="button"
              className="btn primary"
              data-ui="item"
              data-event="settings.browser-extension.connect"
              data-testid="extension-host-connect"
              disabled={busy}
              onClick={() => void handleConnect()}
            >
              {anyStale
                ? 'Reconnect Browsers'
                : connectedCount > 0
                  ? 'Refresh Browsers'
                  : 'Connect Browsers'}
            </button>
            {connectedCount > 0 ? (
              <button
                type="button"
                className="btn quiet"
                data-ui="item"
                data-event="settings.browser-extension.disconnect"
                data-testid="extension-host-disconnect"
                disabled={busy}
                onClick={() => setAskingDisconnect(true)}
              >
                Disconnect…
              </button>
            ) : null}
          </div>
        </SettingRow>

        {installedBrowsers.map((browser) => (
          <SettingRow
            key={browser.id}
            setting={`browser-${browser.id}`}
            label={browser.name}
            help={browserStateText(browser)}
            testId={`extension-browser-${browser.id}`}
          />
        ))}
      </div>

      <GroupHead id={`${id}-install`}>Get the Extension</GroupHead>
      <div className="settings-group" aria-labelledby={`${id}-install`}>
        <SettingRow
          setting="chrome-and-chromium-browsers"
          label="Chrome and Chromium Browsers"
          help="Works in Chrome, Edge, Brave, Arc, Vivaldi, Opera and Chromium."
        >
          <a
            href={CHROME_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn quiet"
            data-ui="item"
            data-event="settings.browser-extension.get-chrome"
          >
            Get for Chrome…
          </a>
        </SettingRow>
        <SettingRow
          setting="firefox-and-gecko-browsers"
          label="Firefox and Gecko Browsers"
          help="Works in Firefox, Zen and LibreWolf."
        >
          <a
            href={FIREFOX_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn quiet"
            data-ui="item"
            data-event="settings.browser-extension.get-firefox"
          >
            Get for Firefox…
          </a>
        </SettingRow>
      </div>

      {askingDisconnect ? (
        <ConfirmDialog
          title="Disconnect Browsers from This Mac?"
          testId="extension-host-disconnect-confirm"
          onCancel={() => setAskingDisconnect(false)}
          onSubmit={() => void handleDisconnect()}
        >
          <p>
            Penmoss will disconnect from your browsers on this Mac. The extension will fall back to
            your relay if signed in.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="settings.browser-extension.disconnect.cancel"
              onClick={() => setAskingDisconnect(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger-fill"
              data-ui="submit"
              data-event="settings.browser-extension.disconnect.confirm"
            >
              Disconnect
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
