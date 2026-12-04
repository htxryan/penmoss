/**
 * View Settings… (PEN-269, PEN-270): the shown view's layout settings, kept in the base's file:
 * a Table's row height and summary row; a Board's and Cards' come with their layouts.
 */
import type { BaseView } from '@penmoss/core/bases';
import type * as Y from '@y/y';
import { useId } from 'react';
import { Switch } from '../pages/settings-rows';
import { Segmented } from '../shell/Segmented';
import {
  type BaseProperty,
  type RowHeight,
  rowHeightOf,
  saveView,
  showsSummaries,
  withSetting,
} from './model';
import { BasePopover, PopRow } from './Popover';

export function ViewSettings({
  doc,
  view,
  onClose,
}: {
  readonly doc: Y.Doc;
  readonly view: BaseView;
  readonly properties: readonly BaseProperty[];
  readonly onClose: () => void;
}) {
  const id = useId();
  const set = (key: string, value: unknown) => saveView(doc, withSetting(view, key, value));
  return (
    <BasePopover
      label={`${view.name} Settings`}
      dialog="baseViewSettings"
      className="bx-viewsettings"
      testId="base-view-settings"
      onClose={onClose}
    >
      <div className="settings-group">
        {view.type === 'table' ? (
          <>
            <PopRow label="Row Height" labelId={`${id}-rh`}>
              <Segmented<RowHeight>
                name={`${id}-rowheight`}
                labelledBy={`${id}-rh`}
                value={rowHeightOf(view)}
                event="base.view.row-height"
                options={[
                  { value: 'small', label: 'Short' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'tall', label: 'Tall' },
                ]}
                onChange={(value) => set('rowHeight', value === 'small' ? undefined : value)}
              />
            </PopRow>
            <PopRow label="Summary Row" labelFor={`${id}-sum`}>
              <Switch
                id={`${id}-sum`}
                data-event="base.view.summary-row"
                checked={showsSummaries(view)}
                onChange={(event) =>
                  set('penmossSummaryRow', event.target.checked ? undefined : false)
                }
              />
            </PopRow>
          </>
        ) : null}
      </div>
    </BasePopover>
  );
}
