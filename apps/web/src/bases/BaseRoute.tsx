/**
 * A base's page (PEN-27, PEN-269): its name, its views as tabs, the shown view's Options and New
 * Note in one bar, and the view itself. Base Actions, at the tab strip's end, has Base
 * Settings… (New Notes Go In) and what a note's actions have for a base: Rename Base, Pin to
 * Quick Access, Open in New Window, Move to Folder…, Copy Agent Reference and Move to Trash.
 */
import {
  type BaseFile,
  type BaseView,
  type Lane,
  type QueryResult,
  baseProperties,
  baseStats,
  findProperty,
  isShownLayout,
  laneKind,
  layoutState,
  optionProperties,
  queryJson,
  withColumns,
  withSetting,
  withView,
  laneValue,
  propertyLabel,
} from '@penmoss/core/bases';
import { MAX_BOOKMARKS } from '@penmoss/core/quick-access';
import {
  type PropertyType,
  type PropertyValue,
  type PropertySchema,
  isChoiceType,
  optionValuesOf,
} from '@penmoss/core/properties';
import { displayTitle } from '@penmoss/core/titles';
import { folderPath } from '@penmoss/core/workspace';
import { setNewNotesIn } from '@penmoss/model/base';
import {
  TOP_LEVEL,
  automaticPlace,
  folderByPath,
  newNotePlace,
  newNoteProperties,
} from '@penmoss/model/base-edit';
import { setTitle } from '@penmoss/model/note';
import { removeProperty, setProperty } from '@penmoss/model/properties';
import { WorkspaceError } from '@penmoss/model/workspace';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCommand, useCommandShown, useCommands } from '../commands/hooks';
import { EditOptionsDialog } from '../notes/EditOptions';
import { COPIED_AGENT_REFERENCE, useCopyAgentReference } from '../notes/agent-reference';
import { useOpenInBrowser } from '../notes/open-in-browser';
import { OpenInAppButton } from '../relay/OpenInAppButton';
import { useNoteList, useNotes } from '../notes/hooks';
import { useQuickAccess } from '../notes/quick-access';
import { navigate, notePath } from '../router';
import { AppBar } from '../shell/AppBar';
import { useNarrowWindow } from '../shell/media';
import { Menu, MenuItem } from '../shell/Menu';
import { useSource } from '../sources/hooks';
import { useStripEnd, useTabs } from '../tabs/hooks';
import { closeTabsOfTrashed } from '../tabs/trash';
import { showToast } from '../toasts/toasts';
import { trashedNote } from '../trash/trashed';
import { openNoteWindow } from '../window/open';
import { FolderPicker } from '../workspace/FolderPicker';
import { folderChoices, planMoveTo } from '../workspace/model';
import { useWorkspace, useWorkspaceState } from '../workspace/hooks';
import { folderTreeOf, useFolderTree } from '../workspace/tree';
import { BaseColumns } from './BasePanel';
import { BoardView } from './BoardView';
import { BulkBar } from './BulkBar';
import { CardsView } from './CardsView';
import { useBaseSelection } from './selection';
import { ListView } from './ListView';
import { PluginLayoutView } from './PluginLayoutView';
import { usePluginRegistry } from '../plugins/use-plugins';
import { type BuilderContext, saveView, useOpenBase } from './model';
import { fillNewNote } from './new-note';
import { BasePopover, PopRow } from './Popover';
import { useBaseFiles, useBaseQuery } from './query';
import { TableView } from './TableView';
import {
  FilterEditor,
  FilterPanel,
  GroupPanel,
  OptionsMenu,
  PropertiesPanel,
  ResultsPanel,
  SortPanel,
  type Tool,
} from './Tools';
import { shownViews } from './shown-views';
import { ViewTabs } from './ViewTabs';
import { ViewSettings } from './ViewSettings';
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
    <BaseColumns id={id} replica={open.replica}>
      <BasePage id={id} doc={open.replica.doc} title={title} base={base} />
    </BaseColumns>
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
  const notes = useNotes();
  const workspace = useWorkspace();
  const { snapshot } = useWorkspaceState();
  const list = useNoteList();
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
    const folderId = snapshot.notes.find((note) => note.id === id)?.folderId ?? null;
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
          (id) => findProperty(properties, id)?.label ?? propertyLabel(base, id),
        ).join(' · ')
      : null;
  const folders = useMemo(
    () =>
      snapshot.folders
        .map((folder) => folderPath(snapshot.folders, folder.id) ?? '')
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
    [snapshot.folders],
  );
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

  const saveCell = (noteId: string, name: string, value: PropertyValue, type: PropertyType) => {
    if (isChoiceType(type)) workspace.addPropertyOptions(name, optionValuesOf(value));
    notes
      .editNote(noteId, (noteDoc) =>
        setProperty(noteDoc, name, value, null, type === 'other' ? undefined : type),
      )
      .catch((error: unknown) =>
        showToast({
          text: `Couldn’t change ${name}: ${error instanceof Error ? error.message : String(error)}`,
          tone: 'error',
          testId: 'base-cell-error',
        }),
      );
  };

  const tabs = useTabs();
  const openRow = (noteId: string, where: 'here' | 'tab') => {
    if (where === 'tab' && tabs) tabs.open(notePath(noteId), false);
    else navigate(notePath(noteId));
  };
  const newNote = (
    extra: Readonly<Record<string, PropertyValue>> = {},
    folder?: { readonly id: string | null; readonly name: string },
  ) => {
    const place = folder
      ? { folderId: folder.id, name: folder.name, automatic: false }
      : newNotePlace(snapshot, base, view, id);
    const properties = newNoteProperties(base, view, extra);
    const noteId = notes.create(new Date(), { folderId: place.folderId });
    workspace.registerNote(noteId, place.folderId);
    if (Object.keys(properties).length) {
      void notes.editNote(noteId, (noteDoc) => fillNewNote(noteDoc, properties));
    }
    showToast({
      text: `New note in ${place.folderId === null ? place.name : `“${place.name}”`}`,
      tone: 'done',
      testId: 'base-new-note-toast',
    });
    if (tabs) tabs.open(notePath(noteId), false);
    else navigate(notePath(noteId));
  };

  // A Board's card moved to another lane: the lanes' property set (or removed, for the None
  // lane), or the note moved to the lane's folder.
  const moveCard = (fileId: string, lane: Lane) => {
    const by = view?.groupBy?.property;
    if (!by) return;
    const kind = laneKind(by);
    if (kind === 'folder') {
      const path = lane.key === null ? '' : String(lane.label);
      const folderId = path === '' ? null : (folderByPath(snapshot, path) ?? undefined);
      if (folderId === undefined) return;
      const plan = planMoveTo(
        folderTreeOf(workspace.getState().snapshot, list).tree,
        fileId,
        folderId,
      );
      if (plan.type !== 'move') {
        if (plan.type === 'refused') showToast({ text: plan.reason, tone: 'error' });
        return;
      }
      try {
        workspace.apply(plan);
      } catch (error) {
        if (!(error instanceof WorkspaceError)) throw error;
        showToast({ text: `${error.message}.`, tone: 'error' });
      }
      return;
    }
    if (kind !== 'property') return;
    const name = by.startsWith('note.') ? by.slice(5) : by;
    const value = laneValue(lane.key);
    if (value === null) {
      void notes.editNote(fileId, (noteDoc) => removeProperty(noteDoc, name));
      return;
    }
    saveCell(fileId, name, value, schema[name]?.type ?? 'other');
  };

  const moveCards = (fileIds: readonly string[], lane: Lane) => {
    for (const fileId of fileIds) moveCard(fileId, lane);
  };

  // New Note in a Board's lane: with the lane's value, or in the lane's folder.
  const newNoteIn = (lane: Lane) => {
    const by = view?.groupBy?.property;
    if (!by) return;
    if (laneKind(by) === 'folder') {
      const path = lane.key === null ? '' : String(lane.label);
      const folderId = path === '' ? null : folderByPath(snapshot, path);
      if (folderId === undefined) return;
      newNote({}, { id: folderId, name: path === '' ? 'the top level' : path.split('/').at(-1)! });
      return;
    }
    const value = laneValue(lane.key);
    const name = by.startsWith('note.') ? by.slice(5) : by;
    newNote(value === null ? {} : { [name]: value });
  };

  // What a note's actions do, for a base (the same commands as the palette's).
  const quickAccess = useQuickAccess();
  const copyAgentReference = useCopyAgentReference();
  useCommand('note.delete', () => {
    const done = notes.deleteNote(id);
    if (!closeTabsOfTrashed([id])) navigate('/');
    trashedNote.set({ notes: [{ id, title }], done, from: notes });
  });
  useCommand('note.copyAgentReference', () => {
    void copyAgentReference(id).then((done) =>
      showToast({
        text: done ? COPIED_AGENT_REFERENCE : 'Could not copy the agent reference',
        tone: done ? 'done' : 'error',
        testId: 'copy-status',
      }),
    );
  });
  useCommand(
    'note.pinQuickAccess',
    () => {
      if (!quickAccess.toggle(id)) {
        showToast({
          text: `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to pin this base.`,
          tone: 'error',
        });
      }
    },
    () => quickAccess.canChange,
  );
  useCommand('note.openInNewWindow', () => openNoteWindow(id));
  const canOpenInBrowser = useOpenInBrowser(id);

  const commands = useCommands();
  const runCommand = (command: string) => commands.run(command);
  // Set as Homepage while the Homepage plugin is on (PEN-389).
  const homepageShown = useCommandShown('note.setHomepage');
  const stripEnd = useStripEnd();
  const phone = useNarrowWindow();
  const pinned = quickAccess.ids.includes(id);
  const actions = (
    <div className="note-actions" data-testid="base-actions">
      <OpenInAppButton id={id} />
      <Menu
        label="Base Actions"
        icon="more"
        iconSize={18}
        data-event="base.actions.open"
        testId="base-menu"
      >
        <MenuItem icon="gear" data-event="base.actions.settings" onClick={() => setTool('base')}>
          Base Settings…
        </MenuItem>
        <div className="menu-sep" role="separator" />
        <MenuItem icon="pencil" data-event="base.actions.rename" onClick={() => setRenaming(true)}>
          Rename Base
        </MenuItem>
        {/* The panel's tabs (PEN-311 item 11): on a phone, where the strip is hidden. */}
        {phone ? (
          <>
            <MenuItem
              icon="info"
              data-command="note.backlinks"
              onClick={() => runCommand('note.backlinks')}
            >
              View Metadata
            </MenuItem>
            <MenuItem
              icon="comment"
              data-command="note.comments"
              onClick={() => runCommand('note.comments')}
            >
              Comments
            </MenuItem>
            <MenuItem
              icon="history"
              data-command="note.history"
              onClick={() => runCommand('note.history')}
            >
              Version History
            </MenuItem>
          </>
        ) : null}
        <MenuItem
          icon="agentRef"
          data-command="note.copyAgentReference"
          onClick={() => runCommand('note.copyAgentReference')}
        >
          Copy Agent Reference
        </MenuItem>
        <div className="menu-sep" role="separator" />
        <MenuItem
          icon="pin"
          data-command="note.pinQuickAccess"
          onClick={() => runCommand('note.pinQuickAccess')}
        >
          {pinned ? 'Unpin from Quick Access' : 'Pin to Quick Access'}
        </MenuItem>
        {homepageShown ? (
          <MenuItem
            icon="home"
            data-command="note.setHomepage"
            onClick={() => runCommand('note.setHomepage')}
          >
            Set as Homepage
          </MenuItem>
        ) : null}
        <MenuItem
          icon="windowNew"
          data-command="note.openInNewWindow"
          onClick={() => runCommand('note.openInNewWindow')}
        >
          Open in New Window
        </MenuItem>
        {canOpenInBrowser ? (
          <MenuItem
            icon="globe"
            data-command="note.openInBrowser"
            onClick={() => runCommand('note.openInBrowser')}
          >
            Open in Browser
          </MenuItem>
        ) : null}
        <MenuItem icon="folder" data-command="note.move" onClick={() => runCommand('note.move')}>
          Move to Folder…
        </MenuItem>
        <MenuItem
          icon="trash"
          danger
          data-command="note.delete"
          onClick={() => runCommand('note.delete')}
        >
          Move to Trash
        </MenuItem>
      </Menu>
    </div>
  );

  if (!view) {
    return (
      <>
        <AppBar title={displayTitle(title)} />
        <section className="bx-page" data-testid="base-page">
          <p className="empty-state">This base has no views.</p>
        </section>
      </>
    );
  }
  return (
    <>
      <AppBar title={displayTitle(title)} />
      {stripEnd ? createPortal(actions, stripEnd) : null}
      <section className="bx-page" aria-label={displayTitle(title)} data-testid="base-page">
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
            onOpenInTab={(fileId) => {
              if (tabs) tabs.open(notePath(fileId), false);
              else navigate(notePath(fileId));
            }}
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
          selectedIds={selection.ids}
          properties={properties}
          schema={schema}
          titleOf={titleOf}
          onClear={selection.clear}
        />
      </section>
      {editingOptions && isChoiceType(schema[editingOptions]?.type) ? (
        <EditOptions
          name={editingOptions}
          schema={schema}
          onClose={() => setEditingOptions(null)}
        />
      ) : null}
    </>
  );
}

/** Edit Options… for a Select of the notebook, from a cell's picker. */
function EditOptions({
  name,
  schema,
  onClose,
}: {
  readonly name: string;
  readonly schema: PropertySchema;
  readonly onClose: () => void;
}) {
  const notes = useNotes();
  const workspace = useWorkspace();
  const list = useNoteList();
  const notebook = useSource()?.name ?? 'This Notebook';
  const uses: Record<string, number> = {};
  for (const entry of list) {
    const held = entry.properties?.[name];
    if (held === undefined) continue;
    for (const each of new Set(optionValuesOf(held))) uses[each] = (uses[each] ?? 0) + 1;
  }
  return (
    <EditOptionsDialog
      name={name}
      notebook={notebook}
      options={schema[name]?.options ?? []}
      uses={uses}
      onCancel={onClose}
      onSave={({ options, renames, deleted }) => {
        onClose();
        workspace.setPropertySchemaEntry(name, { type: schema[name]!.type, options });
        if (Object.keys(renames).length === 0 && deleted.size === 0) return;
        notes.changeOptions(name, renames, deleted).catch((error: unknown) => {
          showToast({
            text: `Couldn’t change every note’s ${name}: ${error instanceof Error ? error.message : String(error)}`,
            tone: 'error',
            testId: 'edit-options-error',
          });
        });
      }}
    />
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
  const [name, setName] = useState(title);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save && name.trim() !== '' ? name.trim() : null);
  };
  return (
    <input
      className="input bx-titleinput t-group-head"
      aria-label="Base Name"
      data-event="base.rename-field"
      autoFocus
      maxLength={200}
      value={name}
      onChange={(event) => setName(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(true);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(false);
        }
      }}
    />
  );
}

/** Base Settings…: New Notes Go In, chosen with the app's folder picker, kept in the file. */
function BaseSettings({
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
  readonly base: NonNullable<ReturnType<typeof useOpenBase>['base']>;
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
