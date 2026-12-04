/**
 * View Settings… (PEN-269, PEN-270): the shown view's layout settings, kept in the base's file:
 * a Table's row height and summary row; a Board's lanes, their width and the None lane; Cards'
 * picture, its fit and shape, and the card size.
 */
import {
  type BaseProperty,
  type BaseView,
  type JsonValue,
  type CardSize,
  type LaneWidth,
  type PictureFit,
  type PictureShape,
  type RowHeight,
  CARD_SIZES,
  cardSizeOf,
  cleanView,
  findProperty,
  laneWidthOf,
  PICTURE_SHAPES,
  pictureFitOf,
  pictureShapeOf,
  pictureSourceOf,
  rowHeightOf,
  showsNoneLane,
  showsSummaries,
  withSetting,
} from '@penmoss/core/bases';
import { Select } from '@penmoss/ui/controls/Select';
import type * as Y from '@y/y';
import { useId } from 'react';
import { Switch } from '../pages/settings-rows';
import { Segmented } from '../shell/Segmented';
import { saveView } from './model';
import { BasePopover, PopRow } from './Popover';

export function ViewSettings({
  doc,
  view,
  properties,
  onClose,
}: {
  readonly doc: Y.Doc;
  readonly view: BaseView;
  readonly properties: readonly BaseProperty[];
  readonly onClose: () => void;
}) {
  const id = useId();
  const set = (key: string, value: JsonValue | undefined) =>
    saveView(doc, withSetting(view, key, value));
  const lanesFrom = view.groupBy?.property;
  const lanesLabel = lanesFrom ? (findProperty(properties, lanesFrom)?.label ?? lanesFrom) : null;
  const source = pictureSourceOf(view);
  const picture =
    source.kind === 'first' ? 'first' : source.kind === 'property' ? `p:${source.id}` : '';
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
        {view.type === 'kanban' ? (
          <>
            <PopRow
              label="Lanes From"
              labelFor={`${id}-lanes`}
              help="Moving a card sets this property."
            >
              <Select
                id={`${id}-lanes`}
                size="small"
                data-event="base.view.lanes-from"
                value={lanesFrom ?? ''}
                onChange={(event) => {
                  const next = event.target.value;
                  saveView(
                    doc,
                    cleanView({
                      ...view,
                      groupBy: next ? { property: next, direction: 'ASC' } : undefined,
                      groupOrder: undefined,
                    }),
                  );
                }}
              >
                <option value="">None</option>
                {lanesFrom && !findProperty(properties, lanesFrom) ? (
                  <option value={lanesFrom}>{lanesFrom}</option>
                ) : null}
                {properties
                  .filter((each) => each.id !== 'file.name')
                  .map((each) => (
                    <option key={each.id} value={each.id}>
                      {each.label}
                    </option>
                  ))}
              </Select>
            </PopRow>
            <PopRow label="Lane Width" labelId={`${id}-lw`}>
              <Segmented<LaneWidth>
                name={`${id}-lanewidth`}
                labelledBy={`${id}-lw`}
                value={laneWidthOf(view)}
                event="base.view.lane-width"
                options={[
                  { value: 'narrow', label: 'Narrow' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'wide', label: 'Wide' },
                ]}
                onChange={(value) =>
                  set('penmossLaneWidth', value === 'medium' ? undefined : value)
                }
              />
            </PopRow>
            {lanesLabel ? (
              <PopRow
                label={
                  <>
                    Show the No <span data-user-text="">{lanesLabel}</span> Lane
                  </>
                }
                labelFor={`${id}-none`}
              >
                <Switch
                  id={`${id}-none`}
                  data-event="base.view.none-lane"
                  checked={showsNoneLane(view)}
                  onChange={(event) =>
                    set('penmossNoneLane', event.target.checked ? undefined : false)
                  }
                />
              </PopRow>
            ) : null}
          </>
        ) : null}
        {view.type === 'cards' ? (
          <>
            <PopRow
              label="Picture"
              labelFor={`${id}-pic`}
              help="A picture, a link to one, or a colour."
            >
              <Select
                id={`${id}-pic`}
                size="small"
                data-event="base.view.picture"
                value={picture}
                onChange={(event) => {
                  const next = event.target.value;
                  saveView(
                    doc,
                    withSetting(
                      withSetting(
                        view,
                        'penmossImage',
                        next === 'first' ? 'first-picture' : undefined,
                      ),
                      'image',
                      next.startsWith('p:') ? next.slice(2) : undefined,
                    ),
                  );
                }}
              >
                <option value="">None</option>
                <option value="first">The Note’s First Picture</option>
                {properties
                  .filter((each) => each.source !== 'file')
                  .map((each) => (
                    <option key={each.id} value={`p:${each.id}`}>
                      Property: {each.label}
                    </option>
                  ))}
              </Select>
            </PopRow>
            <PopRow label="Fit" labelId={`${id}-fit`}>
              <Segmented<PictureFit>
                name={`${id}-fitting`}
                labelledBy={`${id}-fit`}
                value={pictureFitOf(view)}
                event="base.view.fit"
                options={[
                  { value: 'cover', label: 'Cover' },
                  { value: 'contain', label: 'Contain' },
                ]}
                onChange={(value) => set('imageFit', value === 'cover' ? undefined : value)}
              />
            </PopRow>
            <PopRow label="Picture Shape" labelFor={`${id}-shape`}>
              <Select
                id={`${id}-shape`}
                size="small"
                data-event="base.view.shape"
                value={pictureShapeOf(view)}
                onChange={(event) => {
                  const next = event.target.value as PictureShape;
                  set('imageAspectRatio', next === 'portrait' ? undefined : PICTURE_SHAPES[next]);
                }}
              >
                <option value="portrait">Portrait (2:3)</option>
                <option value="square">Square</option>
                <option value="landscape">Landscape (3:2)</option>
              </Select>
            </PopRow>
            <PopRow label="Card Size" labelId={`${id}-size`}>
              <Segmented<CardSize>
                name={`${id}-cardsize`}
                labelledBy={`${id}-size`}
                value={cardSizeOf(view)}
                event="base.view.card-size"
                options={[
                  { value: 'small', label: 'Small' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'large', label: 'Large' },
                ]}
                onChange={(value) =>
                  set('cardSize', value === 'medium' ? undefined : CARD_SIZES[value])
                }
              />
            </PopRow>
          </>
        ) : null}
      </div>
    </BasePopover>
  );
}
