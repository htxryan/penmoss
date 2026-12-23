import { useMemo } from 'react';
import { DAD_JOKES } from '@penmoss/core/dad-jokes';
import { useFeatureOn } from '../plugins';
import { deviceStorage } from '../device-pref';
import { drawJoke } from './joke-deck';
import { formatCombo } from '@penmoss/editor/keys';
import { useKeys } from '../commands';

/**
 * With no note open, at every width and on every client: a dad joke (or, with the Dad Jokes
 * plugin off, Welcome to Penmoss) and two lines on where to start (A1576, A1719).
 */
export function Home() {
  const newNoteKeys = useKeys('note.new');
  const paletteKeys = useKeys('app.palette');
  // Dad Jokes, a built-in plugin, in the Primary Notebook (PEN-389).
  const jokes = useFeatureOn('dadJokes');
  // Dealt once as the empty state appears while jokes are on, not on each render, and never
  // while they're off, so none is used up.
  const joke = useMemo(() => (jokes ? drawJoke(DAD_JOKES, deviceStorage()) : null), [jokes]);
  return (
    <div className="home">
      <div className="empty-state" data-testid="empty-state">
        <svg className="empty-art" viewBox="0 0 72 72" aria-hidden="true" focusable="false">
          <rect x="16" y="12" width="40" height="50" rx="4" className="art-page" />
          <path d="M24 26h24M24 34h18M24 42h21" className="art-lines" />
          <path d="M14 60c6-8 12-10 22-10s14 4 22 10" className="art-moss" />
        </svg>
        {/* A dad joke where "No note open" was, a new one each time this shows (A1576); with
            the Dad Jokes plugin off, a welcome. */}
        <h2 className="empty-joke" data-testid="empty-joke">
          {joke ?? 'Welcome to Penmoss'}
        </h2>
        <p data-testid="empty-hint">
          Open a note or create one with <strong>New Note</strong>
          {newNoteKeys[0] ? (
            <span className="key-hint"> ({formatCombo(newNoteKeys[0])})</span>
          ) : null}
          .
        </p>
        <p data-testid="empty-hint">
          Or open the <strong>Command Palette</strong>
          {paletteKeys[0] ? (
            <span className="key-hint"> ({formatCombo(paletteKeys[0])})</span>
          ) : null}
          .
        </p>
      </div>
    </div>
  );
}
