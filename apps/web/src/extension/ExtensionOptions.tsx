/**
 * Browser extension Options page shell (PEN-254 T1).
 *
 * Uses Penmoss's real Settings primitives (`SettingsHeader`, `GroupHead`, `SettingRow`) with
 * groups ready for Backend (T2/T3), Notes (T4), New Tab (T6) and Keyboard Shortcuts.
 */
import { useEffect, useId } from 'react';
import { record } from '../analytics/record';
import { GroupHead, SettingRow } from '../pages/settings-rows';
import { currentExtensionBackend } from './start';
import './extension-options.css';

export function ExtensionOptions() {
  const headingId = useId();
  const backend = currentExtensionBackend();

  useEffect(() => {
    record('screen', 'extension-options');
  }, []);

  return (
    <main className="ext-options" data-testid="extension-options">
      <section className="settings-section" aria-labelledby={headingId}>
        <div className="settings-head">
          <div className="settings-head-row">
            <h1 id={headingId} className="settings-head-title" data-testid="settings-title">
              Browser Extension
            </h1>
          </div>
          <p className="settings-head-intro">{backend.label}</p>
        </div>

        <GroupHead id={`${headingId}-backend`} scope>
          Backend
        </GroupHead>
        <div className="settings-group" aria-labelledby={`${headingId}-backend`}>
          <SettingRow setting="extension-backend" label="Connection" help={backend.label} />
        </div>

        <GroupHead id={`${headingId}-notes`} scope>
          Notes
        </GroupHead>
        <div className="settings-group" aria-labelledby={`${headingId}-notes`}>
          <SettingRow setting="extension-open-in" label="Open Notes In" />
        </div>

        <GroupHead id={`${headingId}-newtab`} scope>
          New Tab
        </GroupHead>
        <div className="settings-group" aria-labelledby={`${headingId}-newtab`}>
          <SettingRow setting="extension-new-tab" label="Journal as New Tab" />
        </div>

        <GroupHead id={`${headingId}-shortcuts`} scope>
          Keyboard Shortcuts
        </GroupHead>
        <div className="settings-group" aria-labelledby={`${headingId}-shortcuts`}>
          <SettingRow setting="extension-shortcut-panel" label="Open Side Panel">
            <kbd className="ext-kbd">⌥⇧P</kbd>
          </SettingRow>
          <SettingRow setting="extension-shortcut-popup" label="Quick Capture">
            <kbd className="ext-kbd">⌥⇧N</kbd>
          </SettingRow>
          <SettingRow setting="extension-shortcut-clip" label="Clip This Page">
            <kbd className="ext-kbd">⌥⇧S</kbd>
          </SettingRow>
        </div>
      </section>
    </main>
  );
}
