/**
 * Results… popover (PEN-269, PEN-409): sets the row limit and copies or exports the view's rows.
 */
import { type BaseView, type QueryResult, cleanView, csvOf, tableText } from '@penmoss/core/bases';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { useId, type RefObject } from 'react';
import { showToast } from '../toasts';
import { saveView } from './model';
import { BasePopover, PopRow } from './Popover';

const LIMITS = [10, 25, 50, 100, 250, 500];

export function ResultsPanel({
  doc,
  title,
  view,
  result,
  titleOf,
  opener,
  onClose,
}: {
  readonly doc: Y.Doc;
  readonly title: string;
  readonly view: BaseView;
  readonly result: QueryResult | null;
  readonly titleOf: (id: string) => string;
  readonly opener: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const id = useId();
  const limits = view.limit && !LIMITS.includes(view.limit) ? [view.limit, ...LIMITS] : LIMITS;
  return (
    <BasePopover
      label="Results"
      dialog="baseResults"
      opener={opener}
      className="bx-resultspop"
      testId="base-results"
      onClose={onClose}
    >
      <div className="settings-group">
        <PopRow label="Show at Most" labelFor={`${id}-limit`}>
          <Select
            id={`${id}-limit`}
            size="small"
            data-event="base.results.limit"
            value={view.limit ? String(view.limit) : 'all'}
            onChange={(event) => {
              const value = event.target.value;
              saveView(
                doc,
                cleanView({ ...view, limit: value === 'all' ? undefined : Number(value) }),
              );
            }}
          >
            <option value="all">All Notes</option>
            {limits.map((limit) => (
              <option key={limit} value={String(limit)}>
                {limit} Notes
              </option>
            ))}
          </Select>
        </PopRow>
      </div>
      <div className="bx-equal bx-results-acts">
        <button
          data-ui="submit"
          type="button"
          className="btn"
          data-event="base.results.copy"
          disabled={!result}
          onClick={() => {
            if (!result) return;
            void navigator.clipboard.writeText(tableText(result, titleOf)).then(
              () => showToast({ text: 'Copied as a table', tone: 'done', testId: 'copy-status' }),
              () =>
                showToast({
                  text: 'Couldn’t copy the table',
                  tone: 'error',
                  testId: 'copy-status',
                }),
            );
          }}
        >
          <Icon name="copy" size={14} />
          Copy as Table
        </button>
        <button
          data-ui="submit"
          type="button"
          className="btn"
          data-event="base.results.export"
          disabled={!result}
          onClick={() => {
            if (!result) return;
            const blob = new Blob([csvOf(result, titleOf)], { type: 'text/csv;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `${(title || 'Base').replace(/[\\/:*?"<>|]/g, ' ')} – ${view.name}.csv`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          <Icon name="attach" size={14} />
          Export CSV…
        </button>
      </div>
    </BasePopover>
  );
}
