/**
 * Filter… popover and shared FilterEditor (PEN-269, PEN-311 item 16, PEN-409): builds nested
 * filter groups or edits the whole filter as a single formula expression.
 */
import {
  type BaseDefinition,
  type BaseView,
  type FilterGroup,
  type QueryResult,
  itemFromExpression,
  parseExpression,
  treeExpression,
} from '@penmoss/core/bases';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { useState, type RefObject } from 'react';
import { GroupEditor } from './FilterBuilder';
import { type BuilderContext, type FilterScope, saveTree, treeOf } from './model';
import { BasePopover } from './Popover';

/**
 * Filter…: the view's own filter, as a tree of groups (PEN-311 item 16). The base's filter, for
 * every view, is in Base Settings, with the same controls (`FilterEditor`).
 */
export function FilterPanel({
  doc,
  base,
  view,
  context,
  result,
  total,
  opener,
  onClose,
}: {
  readonly doc: Y.Doc;
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly context: BuilderContext;
  readonly result: QueryResult | null;
  /** How many notes the base could show at all. */
  readonly total: number;
  readonly opener: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  return (
    <BasePopover
      label="Filter"
      dialog="baseFilter"
      opener={opener}
      className="bx-wide"
      testId="base-filter"
      title={null}
      onClose={onClose}
    >
      <FilterEditor
        doc={doc}
        base={base}
        view={view}
        scope="view"
        context={context}
        result={result}
        total={total}
      />
    </BasePopover>
  );
}

/**
 * A filter's builder, Edit as Formula and its count: the view's (Options › Filter…) or the
 * base's, for every view (Base Settings), PEN-311 item 16.
 */
export function FilterEditor({
  doc,
  base,
  view,
  scope,
  context,
  result,
  total,
}: {
  readonly doc: Y.Doc;
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly scope: FilterScope;
  readonly context: BuilderContext;
  readonly result: QueryResult | null;
  readonly total: number;
}) {
  const [formula, setFormula] = useState<string | null>(null);
  const tree = treeOf(base, view, scope);
  const save = (next: FilterGroup) => saveTree(doc, view, scope, next);
  return (
    <>
      <GroupEditor group={tree} context={context} onChange={save} />
      <div className="bx-split">
        <button
          data-ui="submit"
          type="button"
          className="btn quiet"
          aria-pressed={formula !== null}
          data-event="base.filter.edit-formula"
          onClick={() => setFormula(formula === null ? treeExpression(tree) : null)}
        >
          <Icon name="code" size={14} />
          Edit as Formula
        </button>
        <span className="t-meta" data-testid="base-filter-count">
          {result ? `${result.total} of ${total} notes match` : ''}
        </span>
      </div>
      {formula !== null ? (
        <FormulaEditor
          text={formula}
          onChange={setFormula}
          onApply={() => {
            const text = formula.trim();
            save(
              text === '' || text === 'true'
                ? { kind: 'group', mode: 'all', items: [] }
                : { kind: 'group', mode: 'all', items: [itemFromExpression(text)] },
            );
            setFormula(null);
          }}
        />
      ) : null}
    </>
  );
}

function FormulaEditor({
  text,
  onChange,
  onApply,
}: {
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly onApply: () => void;
}) {
  const parsed = text.trim() === '' ? null : parseExpression(text);
  return (
    <div className="bx-fedit">
      <textarea
        className="input bx-mono bx-exprinput"
        aria-label="Filter as a Formula"
        data-event="base.filter.formula-text"
        data-typed="baseFilter"
        data-typed-field="other"
        spellCheck={false}
        rows={3}
        value={text}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className={parsed && !parsed.ok ? 't-help bx-err' : 't-help'} role="status">
        {parsed && !parsed.ok
          ? `Can’t read this formula: ${parsed.error.message}`
          : 'One expression for the whole filter. Apply turns it back into conditions where it can.'}
      </span>
      <div className="bx-equal">
        <button
          data-ui="submit"
          type="button"
          className="btn primary"
          data-event="base.filter.formula-apply"
          disabled={parsed !== null && !parsed.ok}
          onClick={onApply}
        >
          Apply
        </button>
      </div>
    </div>
  );
}
