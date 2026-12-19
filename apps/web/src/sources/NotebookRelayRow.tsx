/**
 * Per-notebook Relay URL setting (PEN-354): kept in the notebook's synced settings (`relay.url`,
 * A827) so every Mac and phone using this notebook offers Open in Browser from note, base and
 * page menus.
 */
import { normalizeRelayUrl } from '@penmoss/core/penmoss-links';
import { RELAY_URL_SETTING, relayUrlOf } from '@penmoss/core/settings';
import { useId, useState, useSyncExternalStore } from 'react';
import { SettingRow } from '../pages/settings-rows';
import type { GitSource } from './git-source';

export function NotebookRelayRow({ source }: { readonly source: GitSource }) {
  const id = useId();
  useSyncExternalStore(
    source.workspace.subscribe,
    source.workspace.getState,
    source.workspace.getState,
  );
  const saved = relayUrlOf(source.workspace.settings()) ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = draft ?? saved;

  const commit = () => {
    if (draft === null) return;
    const trimmed = draft.trim();
    if (!trimmed) {
      source.workspace.setSetting(RELAY_URL_SETTING, undefined);
      setDraft(null);
      setError(null);
      return;
    }
    const normalized = normalizeRelayUrl(trimmed);
    if (!normalized) {
      setError('Enter an https:// relay address, such as https://app.penmoss.app.');
      return;
    }
    source.workspace.setSetting(RELAY_URL_SETTING, normalized);
    setDraft(null);
    setError(null);
  };

  return (
    <SettingRow
      setting="relay-url"
      label="Relay URL"
      labelFor={id}
      help={error ?? undefined}
      testId="notebook-relay"
    >
      <input
        id={id}
        type="url"
        className="input"
        data-event="settings.git-notebooks.relay-url"
        data-testid="notebook-relay-url"
        placeholder="https://app.penmoss.app"
        value={shown}
        aria-invalid={error ? 'true' : undefined}
        onChange={(event) => {
          setDraft(event.target.value);
          if (error) setError(null);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            setDraft(null);
            setError(null);
            event.currentTarget.blur();
          }
        }}
      />
    </SettingRow>
  );
}
