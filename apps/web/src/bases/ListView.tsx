/**
 * List (PEN-376): the view's notes as a bulleted, numbered or plain list, as Obsidian 1.10's List
 * view draws them. Each item's line is the view's first property, a link to its note; the others
 * follow on the line, joined by the separator, or as indented lines. A grouped view shows a list
 * under each group's name.
 */
import {
  type BaseDefinition,
  type BaseProperty,
  type BaseView,
  type QueryResult,
  displayText,
  findProperty,
  indentsProperties,
  isList,
  listFields,
  listMarkersOf,
  listSeparatorOf,
  noteProperty,
  propertyLabel,
} from '@penmoss/core/bases';
import { isChoiceType, type PropertySchema } from '@penmoss/core/properties';
import { OptionChip } from '../notes/OptionPicker';
import { linkHandler, notePath } from '../router';

type QueryRow = QueryResult['rows'][number];

export function ListView({
  base,
  view,
  result,
  properties,
  schema,
  titleOf,
}: {
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly result: QueryResult;
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  readonly titleOf: (id: string) => string;
}) {
  const markers = listMarkersOf(view);
  const indent = indentsProperties(view);
  const separator = listSeparatorOf(view);
  const { first, rest } = listFields(view);
  const labelOf = (id: string) => findProperty(properties, id)?.label ?? propertyLabel(base, id);

  const value = (row: QueryRow, id: string) => {
    const shown = row.values[id] ?? null;
    if (shown === null || displayText(shown) === '') return null;
    const name = noteProperty(id);
    const entry = name ? schema[name] : undefined;
    if (entry && isChoiceType(entry.type)) {
      const values = isList(shown) ? shown.map((each) => displayText(each)) : [displayText(shown)];
      return (
        <span className="bx-chips" aria-label={labelOf(id)}>
          {values.map((each, index) => (
            <OptionChip key={`${index}-${each}`} value={each} options={entry.options ?? []} />
          ))}
        </span>
      );
    }
    return <span data-user-text="">{displayText(shown)}</span>;
  };

  const item = (row: QueryRow) => {
    const title = titleOf(row.file.id);
    const line =
      first === 'file.name' || first === 'file.basename' ? (
        <>
          {row.file.key && !rest.includes('file.key') ? (
            <span className="pm-key-chip">{row.file.key}</span>
          ) : null}
          <span data-user-text="">{title}</span>
        </>
      ) : (
        (value(row, first) ?? <span data-user-text="">{title}</span>)
      );
    const others = rest
      .map((id) => ({ id, shown: value(row, id) }))
      .filter((each) => each.shown !== null);
    return (
      <li
        key={row.file.id}
        className="bx-litem"
        data-testid="base-list-item"
        data-note={row.file.id}
      >
        <a
          data-ui="item"
          className="bx-litemlink"
          href={notePath(row.file.id)}
          data-event="base.list.open"
          onClick={linkHandler(notePath(row.file.id))}
        >
          {line}
        </a>
        {others.length === 0 ? null : indent ? (
          <ul className="bx-lprops">
            {others.map(({ id, shown }) => (
              <li key={id} className="t-meta" aria-label={labelOf(id)}>
                {shown}
              </li>
            ))}
          </ul>
        ) : (
          <span className="t-meta bx-linline">
            {others.map(({ id, shown }, index) => (
              <span key={id} aria-label={labelOf(id)}>
                {index === 0 ? ' ' : separator}
                {shown}
              </span>
            ))}
          </span>
        )}
      </li>
    );
  };

  const list = (rows: readonly QueryRow[], label: string) => {
    const props = { className: `bx-list bx-list-${markers}`, 'aria-label': label };
    return markers === 'number' ? (
      <ol {...props}>{rows.map(item)}</ol>
    ) : (
      <ul {...props}>{rows.map(item)}</ul>
    );
  };

  const groups = result.groups;
  return (
    <div className="bx-body bx-listbody" data-testid="base-list">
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
            {list(group.rows, group.label || 'None')}
          </section>
        ))
      ) : (
        list(result.rows, `${view.name}, List`)
      )}
    </div>
  );
}
