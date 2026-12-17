/**
 * The Footnotes panel (PEN-362): the open note's footnotes in number order, each with its text,
 * then definitions no reference uses. A reference with no definition, and a definition nothing
 * references, say so. A click goes to the footnote in the note. Presentational: the app reads
 * the list from the note's editor, which numbers it as it draws the references.
 */
import type { MouseEvent } from 'react';

export interface FootnoteRow {
  /** Its number, or null for a definition no reference uses. */
  readonly number: number | null;
  /** The label as written, or null for an inline footnote. */
  readonly label: string | null;
  /** Its text, or null when it has no definition. */
  readonly text: string | null;
  /** Where a click goes in the note: its definition, else its first reference. */
  readonly target: number | null;
}

export interface FootnotesProps {
  readonly footnotes: readonly FootnoteRow[];
  readonly onGo: (target: number, event: MouseEvent<HTMLButtonElement>) => void;
}

/** What a row says about itself beside its text: its label when that isn't its number. */
function labelOf(row: FootnoteRow): string | null {
  if (row.label === null) return 'Inline';
  return row.number !== null && row.label === String(row.number) ? null : `[^${row.label}]`;
}

export function Footnotes({ footnotes, onGo }: FootnotesProps) {
  return (
    <section className="footnotes bl-headless" aria-label="Footnotes" data-testid="footnotes">
      {footnotes.length === 0 ? (
        <p className="bl-empty">
          No footnotes yet. Type <kbd>[^</kbd> in the note, or choose Insert Footnote.
        </p>
      ) : (
        <ol className="bl-list fn-list" data-testid="footnote-list">
          {footnotes.map((row, index) => {
            const label = labelOf(row);
            return (
              <li key={`${row.label ?? 'inline'}-${index}`} className="fn-entry">
                <button
                  type="button"
                  className="bl-item fn-row"
                  data-event="note.footnotes.open"
                  disabled={row.target === null}
                  onClick={(event) => {
                    if (row.target !== null) onGo(row.target, event);
                  }}
                >
                  <span
                    className="fn-number"
                    aria-label={row.number === null ? 'Unnumbered' : undefined}
                  >
                    {row.number ?? '–'}
                  </span>
                  <span className="fn-body">
                    <span className={row.text ? 'fn-text' : 'fn-text fn-missing'}>
                      {row.text === null ? 'No Definition' : row.text || 'Empty'}
                    </span>
                    {label || row.number === null ? (
                      <span className="fn-meta">
                        {label ? <span className="fn-label">{label}</span> : null}
                        {row.number === null ? (
                          <span className="fn-flag">Not Referenced</span>
                        ) : null}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
