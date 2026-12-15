/**
 * Cards (PEN-270): a grid of notes, each with a picture chosen per view (none, the note's first
 * picture, or a property holding a picture, a link to one, or a colour), Cover or Contain, a
 * shape, the card size, the view's fields, and sections when the view groups.
 */
import {
  type BaseDefinition,
  type BaseProperty,
  type BaseView,
  type Picture,
  type QueryResult,
  CARD_SIZES,
  cardSizeOf,
  PICTURE_SHAPES,
  pictureFitOf,
  pictureOf,
  pictureShapeOf,
  pictureSourceOf,
} from '@penmoss/core/bases';
import type { PropertySchema } from '@penmoss/core/properties';
import { useEffect, useState, type CSSProperties } from 'react';
import { useNotes } from '../notes/hooks';
import { linkHandler, notePath } from '../router';
import { CardFields } from './BoardView';
import type { BaseSelection } from './selection';

type QueryRow = QueryResult['rows'][number];

export function CardsView({
  base,
  view,
  result,
  properties,
  schema,
  titleOf,
  selection,
}: {
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly result: QueryResult;
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  readonly titleOf: (id: string) => string;
  readonly selection?: BaseSelection;
}) {
  const source = pictureSourceOf(view);
  const fields = (view.order ?? ['file.name']).filter((id) => id !== 'file.name');
  const style = {
    '--bx-card': `${CARD_SIZES[cardSizeOf(view)]}px`,
    '--bx-shape': `${1 / PICTURE_SHAPES[pictureShapeOf(view)]}`,
    '--bx-fit': pictureFitOf(view),
  } as CSSProperties;
  const card = (row: QueryRow) => {
    const selected = selection?.selected.has(row.file.id) ?? false;
    const selecting = (selection?.ids.length ?? 0) > 0;
    return (
      <article
        key={row.file.id}
        className="bx-gcard"
        data-testid="base-gcard"
        data-note={row.file.id}
        data-selected={selected ? 'true' : undefined}
        data-selecting={selecting ? 'true' : undefined}
        onClick={(event) => {
          if (!selection) return;
          if (!(event.metaKey || event.ctrlKey || event.shiftKey)) return;
          if ((event.target as HTMLElement).closest('a, button, input')) return;
          event.preventDefault();
          selection.toggle(row.file.id, event.shiftKey);
        }}
      >
        {selection ? (
          <input
            type="checkbox"
            className="bx-card-sel"
            aria-label={`Select ${titleOf(row.file.id)}`}
            data-event="base.bulk.select"
            data-testid="base-card-select"
            checked={selected}
            onClick={(event) => {
              event.stopPropagation();
              selection.toggle(row.file.id, event.shiftKey);
            }}
            onChange={() => undefined}
          />
        ) : null}
        {source.kind === 'none' ? null : (
          <CardPicture picture={pictureOf(row, source)} title={titleOf(row.file.id)} />
        )}
        <div className="bx-gbody">
          <a
            data-ui="item"
            className="bx-cardtitle"
            href={notePath(row.file.id)}
            data-event="base.cards.open"
            onClick={linkHandler(notePath(row.file.id))}
          >
            {row.file.key && !fields.includes('file.key') ? (
              <span className="pm-key-chip">{row.file.key}</span>
            ) : null}
            <span data-user-text="">{titleOf(row.file.id)}</span>
          </a>
          <CardFields
            row={row}
            fields={fields}
            properties={properties}
            schema={schema}
            base={base}
          />
        </div>
      </article>
    );
  };
  const groups = result.groups;
  return (
    <div className="bx-body" data-testid="base-cards" style={style}>
      {result.rows.length === 0 ? (
        <p className="bx-empty t-help">No notes match this view’s filter.</p>
      ) : groups ? (
        groups.map((group, index) => (
          <section
            key={`${index}:${group.label}`}
            className="bx-cardgroup"
            aria-label={group.label || 'None'}
          >
            <h3 className="t-list-head bx-cardgrouphead">
              <span data-user-text="">{group.label || 'None'}</span>
              <span className="t-meta">{group.rows.length}</span>
            </h3>
            <div className="bx-cards">{group.rows.map(card)}</div>
          </section>
        ))
      ) : (
        <div className="bx-cards" aria-label={`${view.name}, Cards`}>
          {result.rows.map(card)}
        </div>
      )}
    </div>
  );
}

/** A card's picture: an attachment from the notebook, a web address, or a colour. */
function CardPicture({
  picture,
  title,
}: {
  readonly picture: Picture | null;
  readonly title: string;
}) {
  const notes = useNotes();
  const src = picture?.kind === 'image' ? picture.src : null;
  const web = src !== null && /^https?:\/\//i.test(src);
  const [loaded, setLoaded] = useState<{ src: string; url: string | null } | null>(null);
  useEffect(() => {
    if (src === null || web) return;
    const abort = new AbortController();
    let got: string | null = null;
    void notes.attachments.url(src, abort.signal).then((url) => {
      if (abort.signal.aborted) {
        if (url) notes.attachments.release(src);
        return;
      }
      got = url;
      setLoaded({ src, url });
    });
    return () => {
      abort.abort();
      if (got) notes.attachments.release(src);
    };
  }, [notes, src, web]);
  if (picture?.kind === 'colour') {
    return (
      <div
        className="bx-picture"
        style={{ background: picture.colour }}
        role="img"
        aria-label={`Colour of ${title}`}
      />
    );
  }
  const url = web ? src : loaded?.src === src ? loaded.url : null;
  // Still loading: the picture's space, empty, so the card doesn't jump.
  if (src !== null && !web && loaded?.src !== src) return <div className="bx-picture" />;
  if (!url) {
    return (
      <div className="bx-picture bx-nopicture" data-testid="base-no-picture">
        No Picture
      </div>
    );
  }
  return (
    <div className="bx-picture">
      <img src={url} alt={`Picture of ${title}`} loading="lazy" />
    </div>
  );
}
