/**
 * In-app interception for Penmoss deep links (`penmoss://note/<id>[#frag]`) and relay URLs
 * (`https://<relay>/app/notes/<id>[#frag]`, PEN-351, PEN-353). When a clicked link points to a
 * Penmoss note or page on a verified/configured relay or whose ID lives in one of the open
 * notebooks, open it inside the app instead of launching the external browser.
 */
import type { MouseEvent } from 'react';
import { isShortNoteRef } from '@penmoss/core/note-ref';
import { noteRoutePath, parseAnyRelayNoteUrl, parseDeepLinkUrl } from '@penmoss/core/penmoss-links';
import { relayUrlOf } from '@penmoss/core/settings';
import { openIntent, openPath } from '../router';
import { noteOfShortRef, type GitSource } from '../sources';

export function resolveInAppLink(href: string, sources: readonly GitSource[]): string | null {
  const extraOrigins = sources
    .map((source) => relayUrlOf(source.workspace.settings()))
    .filter((origin): origin is string => origin !== null);
  const parsed = parseDeepLinkUrl(href, extraOrigins);
  if (parsed?.kind === 'note') {
    return noteRoutePath(parsed.id, parsed.fragment);
  }
  const relay = parseAnyRelayNoteUrl(href);
  if (!relay) return null;
  if (isShortNoteRef(relay.id)) {
    const found = noteOfShortRef(relay.id, sources);
    if (found?.kind === 'note') return noteRoutePath(found.id, relay.fragment);
    return null;
  }
  if (sources.some((source) => source.notes.knows(relay.id) === true)) {
    return noteRoutePath(relay.id, relay.fragment);
  }
  return null;
}

/** Handles clicks on in-app note links and ⌘-clicked inline `#tag` chips inside a note body. */
export function handleNoteBodyClick(
  event: MouseEvent<HTMLDivElement>,
  sources: readonly GitSource[],
  showTag: (tag: string) => void,
): void {
  const href = (event.target as Element | null)?.closest?.('a[href]')?.getAttribute('href');
  if (href) {
    const target = resolveInAppLink(href, sources);
    if (target) {
      // Read before `preventDefault`: openIntent gives a prevented click no intent.
      const intent = openIntent(event) ?? 'current';
      event.preventDefault();
      event.stopPropagation();
      openPath(target, intent);
      return;
    }
  }
  if (!(event.metaKey || event.ctrlKey)) return;
  const tag = (event.target as HTMLElement).closest<HTMLElement>('.pm-tag')?.dataset['tag'];
  if (tag) showTag(tag);
}
