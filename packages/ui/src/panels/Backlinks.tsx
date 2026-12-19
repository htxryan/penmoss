/**
 * The Backlinks panel (T16): notes that link to the open note, each with the
 * text around its links, and notes that mention its title without linking
 * (after the prototype's panel). Links in the text show their targets'
 * current titles; the open note's own links are highlighted. Presentational:
 * the app loads the lists (online from the index, offline from the replica).
 */
import { linkLabel, type ContextPart } from '@penmoss/core/links';
import { Fragment, type MouseEvent, type ReactNode } from 'react';
import { displayTitle } from '@penmoss/core/titles';

interface BacklinkMention {
  readonly context: readonly ContextPart[];
  readonly embed: boolean;
  readonly heading: string | null;
}

interface BacklinkNote {
  readonly id: string;
  readonly title: string;
  readonly mentions: readonly BacklinkMention[];
}

interface MentionNote {
  readonly id: string;
  readonly title: string;
  readonly snippet: readonly { readonly text: string; readonly match: boolean }[];
}

interface OutgoingLinkEntry {
  /** Null while the target is not a note yet (Not Created). */
  readonly noteId: string | null;
  readonly title: string;
}

interface OutgoingMentionEntry {
  readonly id: string;
  readonly title: string;
  readonly count: number;
}

/** Outgoing Links (PEN-373): what the open note links to, and the notes it names without a link. */
export interface OutgoingProps {
  readonly links: readonly OutgoingLinkEntry[];
  readonly mentions: readonly OutgoingMentionEntry[];
  /** Makes the note a link names (Not Created). */
  readonly onCreate: (title: string) => void;
  /** Links every mention of the note in the open note; null where it cannot be edited. */
  readonly onLink: ((noteId: string) => void) | null;
}

export interface BacklinksProps {
  /** The open note. */
  readonly noteId: string;
  readonly linked: readonly BacklinkNote[];
  readonly unlinked: readonly MentionNote[];
  /** True while the lists are loading for the first time. */
  readonly loading?: boolean;
  /** True while only the unlinked mentions are still being looked for (PEN-337). */
  readonly unlinkedLoading?: boolean;
  /** Shown under the heading, e.g. that the lists come from this device only. */
  readonly note?: string | null;
  /** A note's current title (null when unknown), for links in the context. */
  readonly titleOf: (noteId: string) => string | null;
  readonly hrefOf: (noteId: string) => string;
  readonly onOpen: (noteId: string, event: MouseEvent<HTMLAnchorElement>) => void;
  /** In a panel of its own, which names it (PEN-311 item 14): no heading of its own. */
  readonly headless?: boolean;
  /** The Links panel's second half (PEN-373); left out, only backlinks show. */
  readonly outgoing?: OutgoingProps;
}

const shownTitle = displayTitle;

function Context({
  parts,
  noteId,
  titleOf,
}: {
  parts: readonly ContextPart[];
  noteId: string;
  titleOf: (noteId: string) => string | null;
}): ReactNode {
  return parts.map((part, index) => {
    if (typeof part === 'string') return <Fragment key={index}>{part}</Fragment>;
    const label = linkLabel(part, part.noteId ? titleOf(part.noteId) : null);
    return part.noteId === noteId ? (
      <mark key={index}>{label}</mark>
    ) : (
      <span key={index} className="bl-link">
        {label}
      </span>
    );
  });
}

export function Backlinks(props: BacklinksProps) {
  const { noteId, linked, unlinked, loading, note, titleOf, hrefOf, onOpen, headless, outgoing } =
    props;
  const lookingForMentions = loading === true || props.unlinkedLoading === true;
  const count = linked.length;
  return (
    <section
      className={headless ? 'backlinks bl-headless' : 'backlinks'}
      aria-labelledby={headless ? undefined : 'backlinks-heading'}
      aria-label={headless ? (outgoing ? 'Links' : 'Backlinks') : undefined}
      data-testid="backlinks"
    >
      {headless ? null : (
        <h2 id="backlinks-heading" className="bl-heading">
          Backlinks <span className="bl-count">{loading ? '…' : count}</span>
        </h2>
      )}
      {note ? <p className="bl-note">{note}</p> : null}
      {headless && outgoing ? (
        <h2 className="bl-heading bl-section">
          Backlinks <span className="bl-count">{loading ? '…' : count}</span>
        </h2>
      ) : null}
      <h3 className="bl-group">
        Linked Mentions <span className="bl-count">{count}</span>
      </h3>
      {count === 0 ? (
        <p className="bl-empty">
          {loading ? 'Looking for links…' : 'No other notes link here yet.'}
        </p>
      ) : (
        <ul className="bl-list" data-testid="linked-mentions">
          {linked.map((entry) => (
            <li key={entry.id} className="bl-item">
              <a
                className="bl-title"
                data-preview-note={entry.id}
                data-event="note.backlinks.linked"
                href={hrefOf(entry.id)}
                onClick={(event) => onOpen(entry.id, event)}
              >
                {shownTitle(entry.title)}
              </a>
              {entry.mentions.map((mention, index) => (
                <p key={index} className="bl-context">
                  {mention.embed ? <span className="bl-kind">Embeds </span> : null}
                  <Context parts={mention.context} noteId={noteId} titleOf={titleOf} />
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
      <h3 className="bl-group">
        Unlinked Mentions{' '}
        <span className="bl-count">
          {lookingForMentions && unlinked.length === 0 ? '…' : unlinked.length}
        </span>
      </h3>
      {unlinked.length === 0 ? (
        <p className="bl-empty">
          {lookingForMentions ? 'Looking for mentions…' : 'No other notes mention this title.'}
        </p>
      ) : (
        <ul className="bl-list" data-testid="unlinked-mentions">
          {unlinked.map((entry) => (
            <li key={entry.id} className="bl-item">
              <a
                className="bl-title"
                data-preview-note={entry.id}
                data-event="note.backlinks.unlinked"
                href={hrefOf(entry.id)}
                onClick={(event) => onOpen(entry.id, event)}
              >
                {shownTitle(entry.title)}
              </a>
              <p className="bl-context">
                {entry.snippet.map((part, index) =>
                  part.match ? (
                    <mark key={index}>{part.text}</mark>
                  ) : (
                    <Fragment key={index}>{part.text}</Fragment>
                  ),
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
      {outgoing ? <Outgoing {...outgoing} hrefOf={hrefOf} onOpen={onOpen} /> : null}
    </section>
  );
}

function Outgoing({
  links,
  mentions,
  onCreate,
  onLink,
  hrefOf,
  onOpen,
}: OutgoingProps & Pick<BacklinksProps, 'hrefOf' | 'onOpen'>) {
  return (
    <div className="bl-outgoing" data-testid="outgoing-links">
      <h2 className="bl-heading bl-section">
        Outgoing Links <span className="bl-count">{links.length}</span>
      </h2>
      {links.length === 0 ? (
        <p className="bl-empty">This note links to no other notes yet.</p>
      ) : (
        <ul className="bl-list" data-testid="outgoing-linked">
          {links.map((link) => (
            <li key={link.noteId ?? `?${link.title}`} className="bl-item bl-row">
              {link.noteId ? (
                <a
                  className="bl-title"
                  data-event="note.links.outgoing"
                  href={hrefOf(link.noteId)}
                  onClick={(event) => onOpen(link.noteId!, event)}
                >
                  {shownTitle(link.title)}
                </a>
              ) : (
                <>
                  <span className="bl-title bl-missing">
                    {link.title}
                    <span className="bl-kind"> · Not Created</span>
                  </span>
                  <button
                    type="button"
                    className="btn quiet"
                    data-event="note.links.create"
                    onClick={() => onCreate(link.title)}
                  >
                    Create
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <h3 className="bl-group">
        Unlinked Mentions <span className="bl-count">{mentions.length}</span>
      </h3>
      {mentions.length === 0 ? (
        <p className="bl-empty">This note names no other notes without linking them.</p>
      ) : (
        <ul className="bl-list" data-testid="outgoing-unlinked">
          {mentions.map((mention) => (
            <li key={mention.id} className="bl-item bl-row">
              <a
                className="bl-title"
                data-event="note.links.mentioned"
                href={hrefOf(mention.id)}
                onClick={(event) => onOpen(mention.id, event)}
              >
                {shownTitle(mention.title)}
                {mention.count > 1 ? <span className="bl-kind"> · {mention.count}</span> : null}
              </a>
              {onLink ? (
                <button
                  type="button"
                  className="btn quiet"
                  data-event="note.links.link"
                  aria-label={`Link ${shownTitle(mention.title)}`}
                  onClick={() => onLink(mention.id)}
                >
                  Link
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
