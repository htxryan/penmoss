/**
 * A base's page (PEN-27, PEN-269): its name, its views as tabs, the shown view's Options and New
 * Note in one bar, and the view itself. Base Actions, at the tab strip's end, has Base
 * Settings… (New Notes Go In) and what a note's actions have for a base: Rename Base, Pin to
 * Quick Access, Open in New Window, Move to Folder…, Copy Agent Reference and Move to Trash.
 */
import {
  type BaseFile,
  type BaseView,
  type QueryResult,
  baseProperties,
  baseStats,
  findProperty,
  isShownLayout,
  layoutState,
  optionProperties,
  propertyLabel,
  queryJson,
  withColumns,
  withSetting,
  withView,
} from '@penmoss/core/bases';
import { type PropertySchema, isChoiceType } from '@penmoss/core/properties';
import { displayTitle } from '@penmoss/core/titles';
import { folderPath, folderPaths } from '@penmoss/core/workspace';
import { setTitle } from '@penmoss/model/note';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { InTrashNotice, useDeferredNoteList, useItemNoteCommands } from '../notes';
import { usePluginRegistry } from '../plugins';
import { AppBar, InlineNameField } from '../shell';
import { useStripEnd } from '../tabs';
import { registeredNotes, useWorkspace, useWorkspaceState } from '../workspace';
import { BaseActionsMenu } from './BaseActionsMenu';
import { BaseEditOptions } from './BaseEditOptions';
import { BaseColumns } from './BasePanel';
import { BaseSettings } from './BaseSettings';
import { BoardView } from './BoardView';
import { BulkBar } from './BulkBar';
import { CardsView } from './CardsView';
import { FilterPanel } from './FilterPanel';
import { GroupPanel } from './GroupPanel';
import { ListView } from './ListView';
import { type BuilderContext, saveView, useOpenBase } from './model';
import { OptionsMenu, type Tool } from './OptionsMenu';
import { PluginLayoutView } from './PluginLayoutView';
import { PropertiesPanel } from './PropertiesPanel';
import { useBaseFiles, useBaseQuery } from './query';
import { ResultsPanel } from './ResultsPanel';
import { useBaseSelection } from './selection';
import { shownViews } from './shown-views';
import { SortPanel } from './SortPanel';
import { TableView } from './TableView';
import { useBaseActions } from './use-base-actions';
import { ViewSettings } from './ViewSettings';
import { ViewTabs } from './ViewTabs';
import './base.css';

export function BaseRoute({ id }: { readonly id: string }) {
  const { open, title, base } = useOpenBase(id);
  if (!open || !base) {
    return (
      <p className="graph-loading" role="status">
        <span className="spinner" aria-hidden="true" />
        Opening the base…
      </p>
    );
  }
  return (
    <div className="bx-route">
      <AppBar title={displayTitle(title)} />
      <BaseColumns id={id} replica={open.replica}>
        <BasePage id={id} doc={open.replica.doc} title={title} base={base} />
      </BaseColumns>
    </div>
  );
}

function BasePage({
  id,
  doc,
  title,
  base,
}: {
  readonly id: string;
  readonly doc: Y.Doc;
  readonly title: string;
  readonly base: NonNullable<ReturnType<typeof useOpenBase>['base']>;
}) {
  const workspace = useWorkspace();
  const { snapshot } = useWorkspaceState();
  const list = useDeferredNoteList();
  const files = useBaseFiles();
  const schema: PropertySchema = useMemo(
    () => snapshot.propertySchema ?? {},
    [snapshot.propertySchema],
  );
  const [shown, setShown] = useState(() => shownViews.get(id) ?? base.views[0]?.id ?? '');
  const view: BaseView | undefined = base.views.find((each) => each.id === shown) ?? base.views[0];
  const pick = (next: string) => {
    shownViews.set(id, next);
    setShown(next);
  };
  const [tool, setTool] = useState<Tool | 'view' | 'base' | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [editingOptions, setEditingOptions] = useState<string | null>(null);
  const optionsAnchor = useRef<HTMLDivElement>(null);
  const optionsButton = useRef<HTMLElement | null>(null);
  useEffect(() => {
    optionsButton.current =
      optionsAnchor.current?.querySelector<HTMLElement>('[data-testid="base-options"]') ?? null;
  });

  // `this` in the base's formulas: the base's own file.
  const self = useMemo((): BaseFile => {
    const folderId = registeredNotes(snapshot).get(id)?.folderId ?? null;
    const folder = folderId ? (folderPath(snapshot.folders, folderId) ?? '') : '';
    const name = `${displayTitle(title)}.base`;
    return {
      id,
      name,
      path: folder ? `${folder}/${name}` : name,
      folder,
      ext: 'base',
      size: 0,
      ctime: 0,
      mtime: 0,
      tags: [],
      links: [],
      properties: {},
    };
  }, [id, title, snapshot]);
  const result: QueryResult | null = useBaseQuery(base, view?.id, self, files);
  const properties = useMemo(() => baseProperties(base, files, schema), [base, files, schema]);
  // The view's facts in the header (PEN-278): the same words as Android's, from core.
  const stats =
    result && view
      ? baseStats(
          base,
          view,
          result,
          (propId) => findProperty(properties, propId)?.label ?? propertyLabel(base, propId),
        ).join(' · ')
      : null;
  const folders = useMemo(() => {
    const pathOf = folderPaths(snapshot.folders);
    return snapshot.folders
      .map((folder) => pathOf(folder.id) ?? '')
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  }, [snapshot.folders]);
  const context: BuilderContext = useMemo(
    () => ({ properties, schema, folders }),
    [properties, schema, folders],
  );
  const titles = useMemo(() => new Map(list.map((entry) => [entry.id, entry.title])), [list]);
  const titleOf = (noteId: string) => displayTitle(titles.get(noteId) ?? '');
  const orderedIds = useMemo(() => {
    if (!result) return [];
    if (result.groups) return result.groups.flatMap((group) => group.rows.map((r) => r.file.id));
    return result.rows.map((r) => r.file.id);
  }, [result]);
  const selection = useBaseSelection(orderedIds, `${id}:${view?.name ?? ''}`);

  // A plugin's layout (PEN-376): its rows carry what its Property options name, too.
  const registry = usePluginRegistry();
  const plugged =
    view && !isShownLayout(view.type) ? registry.baseViews().get(view.type) : undefined;
  const layoutView = useMemo(
    () =>
      plugged?.on && view ? withColumns(view, optionProperties(view, plugged.view.options)) : null,
    [plugged, view],
  );
  const layoutBase = useMemo(
    () => (layoutView ? withView(base, layoutView) : null),
    [base, layoutView],
  );
  const layoutResult = useBaseQuery(layoutBase, layoutView?.id, self, files);
  const shownLayout = useMemo(
    () =>
      layoutResult && view
        ? layoutState(
            queryJson(layoutResult),
            view,
            (noteId) => displayTitle(titles.get(noteId) ?? ''),
            { id, title: displayTitle(title) },
            { embedded: false, readOnly: false },
          )
        : null,
    [layoutResult, view, titles, id, title],
  );

  const page = useRef<HTMLElement>(null);
  const { saveCell, openRow, openInTab, newNote, moveCard, moveCards, newNoteIn } = useBaseActions({
    id,
    base,
    view,
    snapshot,
    schema,
    page,
  });

  // What a note's actions do, for a base (the same commands as the palette's).
  const { pinned, canOpenInBrowser } = useItemNoteCommands({
    id,
    getTitle: () => title,
    noun: 'base',
  });

  const stripEnd = useStripEnd();
  const actions = (
    <BaseActionsMenu
      id={id}
      pinned={pinned}
      canOpenInBrowser={canOpenInBrowser}
      onSettings={() => setTool('base')}
      onRename={() => setRenaming(true)}
    />
  );

  if (!view) {
    return (
      <section className="bx-page" data-testid="base-page">
        <p className="empty-state">This base has no views.</p>
      </section>
    );
  }
  return (
    <>
      {stripEnd ? createPortal(actions, stripEnd) : null}
      <section
        ref={page}
        className="bx-page"
        aria-label={displayTitle(title)}
        data-testid="base-page"
      >
        <div className="bx-head">
          {renaming ? (
            <BaseNameField
              title={title}
              onDone={(next) => {
                setRenaming(false);
                if (next !== null && next !== title) setTitle(doc, next);
              }}
            />
          ) : (
            <h2 className="t-group-head" data-user-text="">
              {displayTitle(title)}
            </h2>
          )}
          {stats ? (
            <span className="t-meta bx-stats" data-testid="base-count" title={stats}>
              {stats}
            </span>
          ) : null}
          <span className="bx-fill" />
          <div className="bx-tools">
            <div className="bx-anchor" ref={optionsAnchor}>
              <OptionsMenu
                base={base}
                view={view}
                result={result}
                properties={properties}
                onOpen={setTool}
                onShow={() => setTool(null)}
              />
              {tool === 'filter' ? (
                <FilterPanel
                  doc={doc}
                  base={base}
                  view={view}
                  context={context}
                  result={result}
                  total={files.length}
                  opener={optionsButton}
                  onClose={() => setTool(null)}
                />
              ) : tool === 'sort' ? (
                <SortPanel
                  doc={doc}
                  view={view}
                  properties={properties}
                  opener={optionsButton}
                  onClose={() => setTool(null)}
                />
              ) : tool === 'group' ? (
                <GroupPanel
                  doc={doc}
                  view={view}
                  properties={properties}
                  opener={optionsButton}
                  onClose={() => setTool(null)}
                />
              ) : tool === 'props' ? (
                <PropertiesPanel
                  doc={doc}
                  base={base}
                  view={view}
                  properties={properties}
                  result={result}
                  opener={optionsButton}
                  onClose={() => setTool(null)}
                />
              ) : tool === 'results' ? (
                <ResultsPanel
                  doc={doc}
                  title={displayTitle(title)}
                  view={view}
                  result={result}
                  titleOf={titleOf}
                  opener={optionsButton}
                  onClose={() => setTool(null)}
                />
              ) : null}
            </div>
            <button
              data-ui="submit"
              type="button"
              className="bx-tool bx-primary"
              data-event="base.new-note"
              data-testid="base-new-note"
              onClick={() => newNote()}
            >
              <Icon name="plus" size={14} />
              <span>New Note</span>
            </button>
          </div>
          {stripEnd ? null : actions}
        </div>
        <InTrashNotice id={id} what="base" />
        <div className="bx-bar">
          <ViewTabs
            doc={doc}
            base={base}
            active={view}
            schema={schema}
            onPick={(next) => {
              setTool(null);
              pick(next);
            }}
            onSettings={() => setTool('view')}
          />
          {tool === 'view' ? (
            <ViewSettings
              doc={doc}
              view={view}
              properties={properties}
              layout={plugged?.on ? plugged.view : undefined}
              onClose={() => setTool(null)}
            />
          ) : null}
        </div>
        {tool === 'base' ? (
          <BaseSettings
            id={id}
            title={displayTitle(title)}
            doc={doc}
            base={base}
            view={view}
            context={context}
            result={result}
            total={files.length}
            onClose={() => setTool(null)}
          />
        ) : null}
        {plugged?.on && shownLayout ? (
          <div className="bx-body bx-layoutbody" data-testid="base-layout">
            <PluginLayoutView
              plugin={plugged.plugin}
              layout={plugged.view}
              state={shownLayout}
              onOpenNote={openRow}
              onSettings={(settings) => {
                let next = view;
                for (const [key, value] of Object.entries(settings)) {
                  next = withSetting(next, key, value === null ? undefined : value);
                }
                saveView(doc, next);
              }}
            />
          </div>
        ) : !isShownLayout(view.type) ? (
          <div className="bx-body">
            <p className="bx-empty t-help" data-testid="base-not-shown">
              {plugged
                ? `Turn on ${plugged.plugin.manifest.name} in Settings → Plugins to show this view.`
                : 'Penmoss doesn’t show this layout yet. It stays in the base’s file as it was, so Obsidian still shows it.'}
            </p>
          </div>
        ) : result && view.type === 'table' ? (
          <TableView
            doc={doc}
            base={base}
            view={view}
            result={result}
            properties={properties}
            context={context}
            schema={schema}
            titleOf={titleOf}
            onSave={saveCell}
            onCreateOption={(name, value) => workspace.addPropertyOptions(name, [value])}
            onEditOptions={setEditingOptions}
            selection={selection}
          />
        ) : result && view.type === 'kanban' ? (
          <BoardView
            base={base}
            view={view}
            result={result}
            properties={properties}
            schema={schema}
            titleOf={titleOf}
            onMove={moveCard}
            onMoveMany={moveCards}
            onNewNote={newNoteIn}
            onOpenInTab={openInTab}
            onChooseLanes={() => setTool('view')}
            selection={selection}
          />
        ) : result && view.type === 'list' ? (
          <ListView
            base={base}
            view={view}
            result={result}
            properties={properties}
            schema={schema}
            titleOf={titleOf}
          />
        ) : result && view.type === 'cards' ? (
          <CardsView
            base={base}
            view={view}
            result={result}
            properties={properties}
            schema={schema}
            titleOf={titleOf}
            selection={selection}
          />
        ) : null}
        <BulkBar
          activeId={id}
          selectedIds={selection.ids}
          properties={properties}
          schema={schema}
          titleOf={titleOf}
          onClear={selection.clear}
        />
      </section>
      {editingOptions && isChoiceType(schema[editingOptions]?.type) ? (
        <BaseEditOptions
          name={editingOptions}
          schema={schema}
          onClose={() => setEditingOptions(null)}
        />
      ) : null}
    </>
  );
}

/** Rename Base: the heading becomes a field; Enter or leaving it saves. */
function BaseNameField({
  title,
  onDone,
}: {
  readonly title: string;
  readonly onDone: (title: string | null) => void;
}) {
  return (
    <InlineNameField
      className="input bx-titleinput t-group-head"
      label="Base Name"
      event="base.rename-field"
      initial={title}
      maxLength={200}
      onCommit={(name) => onDone(name)}
      onCancel={() => onDone(null)}
    />
  );
}
