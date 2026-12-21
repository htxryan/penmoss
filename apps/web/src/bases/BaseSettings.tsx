/**
 * Base Settings… popover (PEN-269, PEN-311 item 16, PEN-409): picks New Notes Go In via the
 * folder picker and edits the base-wide filter shared by every view.
 */
import type { BaseDefinition, BaseView, QueryResult } from '@penmoss/core/bases';
import { folderPath } from '@penmoss/core/workspace';
import { setNewNotesIn } from '@penmoss/model/base';
import { automaticPlace, newNotePlace, TOP_LEVEL } from '@penmoss/model/base-edit';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { useRef, useState } from 'react';
import { folderChoices, FolderPicker, useFolderTree, useWorkspaceState } from '../workspace';
import { FilterEditor } from './FilterPanel';
import type { BuilderContext } from './model';
import { BasePopover, PopRow } from './Popover';

export function BaseSettings({
  id,
  title,
  doc,
  base,
  view,
  context,
  result,
  total,
  onClose,
}: {
  readonly id: string;
  readonly title: string;
  readonly doc: Y.Doc;
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly context: BuilderContext;
  readonly result: QueryResult | null;
  readonly total: number;
  readonly onClose: () => void;
}) {
  const { snapshot } = useWorkspaceState();
  const [picking, setPicking] = useState(false);
  const tree = useFolderTree(picking)?.tree ?? null;
  const chooser = useRef<HTMLButtonElement>(null);
  const backToChooser = () => requestAnimationFrame(() => chooser.current?.focus());
  const place = newNotePlace(snapshot, base, view, id);
  const automatic = automaticPlace(snapshot, base, view, id);
  const automaticName = automatic.folderId === null ? 'Top Level' : automatic.name;
  const label = place.automatic
    ? `Automatic (${automaticName})`
    : place.folderId === null
      ? 'Top Level'
      : (folderPath(snapshot.folders, place.folderId) ?? place.name).replace(/\//g, ' / ');
  return (
    <>
      <BasePopover
        label={`${title} Settings`}
        dialog="baseSettings"
        className="bx-basesettings"
        testId="base-settings"
        onClose={() => {
          if (!picking) onClose();
        }}
      >
        <div className="settings-group">
          <PopRow
            label="New Notes Go In"
            help="New Note and a Board lane’s New Note put notes here. Automatic is the folder the filter names, or else the base’s own folder."
          >
            <button
              data-ui="submit"
              ref={chooser}
              type="button"
              className="btn"
              data-event="base.settings.new-in"
              data-testid="base-new-in"
              onClick={() => setPicking(true)}
            >
              <Icon name="folder" size={14} />
              <span data-user-text="">{label}</span>
            </button>
            {place.automatic ? null : (
              <button
                data-ui="submit"
                type="button"
                className="btn quiet"
                data-event="base.settings.automatic"
                onClick={() => setNewNotesIn(doc, null)}
              >
                Use Automatic
              </button>
            )}
          </PopRow>
        </div>
        {/* The base's own filter, for every view (PEN-311 item 16): Options › Filter… is the view's. */}
        <div className="settings-group" data-testid="base-settings-filter">
          <h3 className="t-group-head bx-settings-head">Filter Every View</h3>
          <FilterEditor
            doc={doc}
            base={base}
            view={view}
            scope="all"
            context={context}
            result={result}
            total={total}
          />
        </div>
      </BasePopover>
      {picking && tree ? (
        <FolderPicker
          title={title}
          label="New Notes Go In"
          placeholder="Find a folder…"
          action="Choose"
          choices={folderChoices(tree)}
          currentId={place.automatic ? undefined : place.folderId}
          onChoose={(folderId) => {
            setPicking(false);
            setNewNotesIn(doc, folderId ?? TOP_LEVEL);
            backToChooser();
          }}
          onClose={() => {
            setPicking(false);
            backToChooser();
          }}
        />
      ) : null}
    </>
  );
}
