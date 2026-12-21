/**
 * Open in Browser (via Relay) command wiring (PEN-354): registers `note.openInBrowser` for the
 * current item (Note, Base, or Page) when its notebook has a Relay URL configured and the app is
 * not already running inside a relay browser session.
 */
import { relayNoteUrl } from '@penmoss/core/penmoss-links';
import { relayUrlOf } from '@penmoss/core/settings';
import { useSyncExternalStore } from 'react';
import { useCommand } from '../commands';
import { host } from '@penmoss/host-api';
import { useSource } from '../sources';

export function useOpenInBrowser(id: string): boolean {
  const source = useSource();
  useSyncExternalStore(
    source ? source.workspace.subscribe : noopSubscribe,
    source ? source.workspace.getState : noopState,
    source ? source.workspace.getState : noopState,
  );
  const relayUrl =
    host().capabilities.openInBrowser && source ? relayUrlOf(source.workspace.settings()) : null;
  useCommand(
    'note.openInBrowser',
    () => {
      if (!relayUrl) return;
      const hash =
        typeof window !== 'undefined' && window.location.hash ? window.location.hash.slice(1) : '';
      window.open(relayNoteUrl(relayUrl, id, hash || null), '_blank', 'noopener');
    },
    () => relayUrl !== null,
  );
  return relayUrl !== null;
}

const noopSubscribe = () => () => undefined;
const noopState = () => null;
