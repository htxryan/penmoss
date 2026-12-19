/**
 * A plugin item's page (PEN-296): its title in the app bar and the actions a base has (Rename,
 * Copy Agent Reference, Quick Access, New Window, Move to Folder…, Move to Trash), around the
 * plugin's viewer. While its plugin is off here, or isn't in this notebook, it says so and
 * offers to turn it on (T1).
 */
import { MAX_BOOKMARKS } from '@penmoss/core/quick-access';
import { displayTitle } from '@penmoss/core/titles';
import { readTitle, setTitle } from '@penmoss/model/note';
import {
  grantOfItems,
  pageAccessItems,
  pageAsks,
  PAGES_ID,
  type KindInfo,
  type KindView,
} from '@penmoss/plugins';
import { PagePermissionsDialog } from './PageAccessDialog';
import { PageDataDialog } from './PageDataDialog';
import { plugins } from './service';
import { Icon } from '@penmoss/ui/icons';
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useCommand, useCommandShown, useCommands } from '../commands/hooks';
import { COPIED_AGENT_REFERENCE, useCopyAgentReference } from '../notes/agent-reference';
import { useOpenInBrowser } from '../notes/open-in-browser';
import { OpenInAppButton } from '../relay/OpenInAppButton';
import { useNotes } from '../notes/hooks';
import type { OpenNote } from '../notes/open-note';
import { useQuickAccess } from '../notes/quick-access';
import { navigate } from '../router';
import { useSource } from '../sources/hooks';
import { AppBar } from '../shell/AppBar';
import { Menu, MenuItem } from '../shell/Menu';
import { Segmented } from '../shell/Segmented';
import { useStripEnd } from '../tabs/hooks';
import { closeTabsOfTrashed } from '../tabs/trash';
import { showToast } from '../toasts/toasts';
import { trashedNote } from '../trash/trashed';
import { openNoteWindow } from '../window/open';
import { PluginFrame } from './frame/PluginFrame';
import { PageFolderMenu } from './PageFolderMenu';
import { ItemColumns, type ItemPanelControl } from './ItemPanel';
import { TurnOnDialog } from './TurnOnDialog';
import { usePluginRegistry } from './use-plugins';
import './plugins.css';

/** Opens the item's document while the page shows; null until it is ready. */
function useOpenItem(id: string): OpenNote | null {
  const notes = useNotes();
  const [open, setOpen] = useState<OpenNote | null>(null);
  useEffect(() => {
    const note = notes.openNote(id);
    let live = true;
    void note.ready.then(() => {
      if (live) setOpen(note);
    });
    return () => {
      live = false;
      setOpen(null);
      note.close();
    };
  }, [notes, id]);
  return open;
}

function useTitle(open: OpenNote | null): string {
  const read = () => (open ? readTitle(open.replica.doc) : '');
  const subscribe = (listener: () => void) => {
    if (!open) return () => undefined;
    open.replica.doc.on('update', listener);
    return () => open.replica.doc.off('update', listener);
  };
  return useSyncExternalStore(subscribe, read, read);
}

/** Where an item page is wide enough for a `wide` view (Side by Side). */
const WIDE_PX = 900;

/** Whether the element is at least WIDE_PX wide, as it resizes. */
function useWide(ref: RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(() => window.innerWidth >= WIDE_PX);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWide(entry.contentRect.width >= WIDE_PX);
    });
    observer.observe(element);
    return () => observer.disconnect();
  });
  return wide;
}

/** The views this width offers: a `wide` one only where there's room. */
function shownViews(views: readonly KindView[] | undefined, wide: boolean): readonly KindView[] {
  return (views ?? []).filter((each) => wide || !each.wide);
}

/**
 * The view an item of `kind` shows, remembered on this device for wide windows and narrow ones
 * apart; at first a wide view where there's room (Side by Side), elsewhere the first other one.
 */
function useItemView(
  kind: string,
  views: readonly KindView[] | undefined,
  wide: boolean,
): [string | undefined, (view: string) => void] {
  const key = `penmoss.item-view.${kind}.${wide ? 'wide' : 'narrow'}`;
  const [, rerender] = useState(0);
  const shown = shownViews(views, wide);
  if (shown.length === 0) return [undefined, () => undefined];
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(key);
  } catch {
    // Storage off: the default each time.
  }
  const fallback = (wide ? shown.find((each) => each.wide) : undefined) ?? shown[0]!;
  const view = shown.some((each) => each.id === saved) ? saved! : fallback.id;
  const set = (next: string) => {
    try {
      localStorage.setItem(key, next);
    } catch {
      // Kept for now only.
    }
    rerender((n) => n + 1);
  };
  return [view, set];
}

/** What a kind is called in a sentence: “a page”, “an outline”. */
function aKind(name: string): string {
  const lower = name.toLowerCase();
  return /^[aeiou]/.test(lower) ? `an ${lower}` : `a ${lower}`;
}

export function PluginItemRoute({
  id,
  kind,
  fragment = null,
}: {
  readonly id: string;
  readonly kind: string;
  readonly fragment?: string | null;
}) {
  const registry = usePluginRegistry();
  const info = registry.kind(kind);
  const open = useOpenItem(id);
  const title = useTitle(open);
  /** The side panel, for the viewer's comment calls. */
  const panelRef = useRef<ItemPanelControl | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const wide = useWide(sectionRef);
  const [view, setView] = useItemView(kind, info?.manifest?.views, wide);
  if (!info || !open) {
    return (
      <p className="graph-loading" role="status">
        <span className="spinner" aria-hidden="true" />
        Opening…
      </p>
    );
  }
  return (
    <ItemPage
      id={id}
      info={info}
      open={open}
      title={title}
      panelRef={panelRef}
      sectionRef={sectionRef}
      views={info.on ? shownViews(info.manifest?.views, wide) : []}
      view={view}
      onView={setView}
    >
      {info.on ? (
        <ItemViewer
          id={id}
          info={info}
          open={open}
          title={title}
          panelRef={panelRef}
          view={view}
          fragment={fragment}
        />
      ) : (
        <PluginOff info={info} title={title} />
      )}
    </ItemPage>
  );
}

/** The plugin's viewer for the item, in its sandboxed frame (T3). */
function ItemViewer({
  id,
  info,
  open,
  title,
  panelRef,
  view,
  fragment,
}: {
  readonly id: string;
  readonly info: KindInfo;
  readonly open: OpenNote;
  readonly title: string;
  readonly panelRef: { current: ItemPanelControl | null };
  readonly view: string | undefined;
  readonly fragment: string | null;
}) {
  const registry = usePluginRegistry();
  const plugin = registry.get(info.pluginId);
  if (!plugin || !info.manifest) return null;
  return (
    <div className="plugin-item-viewer" data-testid="plugin-item-viewer">
      <PluginFrame
        plugin={plugin}
        entry={info.manifest.viewer}
        item={{ id, kind: info.kind, title, doc: open.replica.doc }}
        title={displayTitle(title)}
        panel={panelRef}
        {...(view ? { view } : {})}
        {...(fragment ? { fragment } : {})}
      />
    </div>
  );
}

/** “Garden Dashboard is a page, from Pages.” and Turn On Pages… */
function PluginOff({ info, title }: { readonly info: KindInfo; readonly title: string }) {
  const registry = usePluginRegistry();
  const notebookId = useSource()?.id;
  const plugin = registry.get(info.pluginId);
  const [asking, setAsking] = useState(false);
  return (
    <div className="empty-state plugin-off" data-testid="plugin-item-off">
      <Icon name={info.icon} size={24} />
      <p>
        <span data-user-text="">{displayTitle(title)}</span> is {aKind(info.name)}, from{' '}
        <span data-user-text="">{info.pluginName}</span>.
      </p>
      {plugin ? (
        <>
          <p>
            {plugin.status === 'paused'
              ? `${plugin.manifest.name} now asks for more than it was allowed here.`
              : `${plugin.manifest.name} is turned off here.`}
          </p>
          <button
            type="button"
            className="btn primary"
            data-ui="menu"
            aria-haspopup="dialog"
            data-event="plugin.item.turn-on"
            data-testid="plugin-item-turn-on"
            onClick={() => setAsking(true)}
          >
            Turn On <span data-user-text="">{plugin.manifest.name}</span>…
          </button>
        </>
      ) : (
        <p>That plugin isn’t in this notebook, so it can’t open here.</p>
      )}
      {asking && plugin && notebookId ? (
        <TurnOnDialog notebookId={notebookId} plugin={plugin} onClose={() => setAsking(false)} />
      ) : null}
    </div>
  );
}

function ItemPage({
  id,
  info,
  open,
  title,
  panelRef,
  sectionRef,
  views,
  view,
  onView,
  children,
}: {
  readonly id: string;
  readonly info: KindInfo;
  readonly open: OpenNote;
  readonly title: string;
  readonly panelRef: { current: ItemPanelControl | null };
  readonly sectionRef: RefObject<HTMLElement | null>;
  readonly views: readonly KindView[];
  readonly view: string | undefined;
  readonly onView: (view: string) => void;
  readonly children: ReactNode;
}) {
  const viewsName = useId();
  const notes = useNotes();
  const registry = usePluginRegistry();
  const quickAccess = useQuickAccess();
  const copyAgentReference = useCopyAgentReference();
  const [renaming, setRenaming] = useState(false);
  const [permissions, setPermissions] = useState(false);
  const [pageDataOpen, setPageDataOpen] = useState(false);
  const source = useSource();
  const notebook = source?.id;
  const pagesPlugin = registry.get(info.pluginId);
  // A page's Page Permissions… (PEN-297 T7): what its page.json asks, allowed here or not.
  const isPage = info.pluginId === PAGES_ID && notebook !== undefined;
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
          text: `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to pin this ${info.name.toLowerCase()}.`,
          tone: 'error',
        });
      }
    },
    () => quickAccess.canChange,
  );
  useCommand('note.openInNewWindow', () => openNoteWindow(id));
  const canOpenInBrowser = useOpenInBrowser(id);
  const commands = useCommands();
  const run = (command: string) => commands.run(command);
  // Set as Homepage while the Homepage plugin is on (PEN-389).
  const homepageShown = useCommandShown('note.setHomepage');
  const stripEnd = useStripEnd();
  const pinned = quickAccess.ids.includes(id);
  const actions = (
    <div className="note-actions" data-testid="plugin-item-actions">
      <OpenInAppButton id={id} />
      <Menu
        label={`${info.name} Actions`}
        icon="more"
        iconSize={18}
        data-event="plugin.item.actions.open"
        testId="plugin-item-menu"
      >
        <MenuItem icon="pencil" data-event="plugin.item.rename" onClick={() => setRenaming(true)}>
          Rename {info.name}
        </MenuItem>
        <MenuItem icon="history" data-command="note.history" onClick={() => run('note.history')}>
          Version History
        </MenuItem>
        <MenuItem
          icon="agentRef"
          data-command="note.copyAgentReference"
          onClick={() => run('note.copyAgentReference')}
        >
          Copy Agent Reference
        </MenuItem>
        {isPage ? (
          <>
            <MenuItem
              icon="sliders"
              data-event="page.permissions.open"
              onClick={() => setPermissions(true)}
            >
              Page Permissions…
            </MenuItem>
            <MenuItem
              icon="database"
              data-event="page.data.open"
              onClick={() => setPageDataOpen(true)}
            >
              Page Data…
            </MenuItem>
          </>
        ) : null}
        {isPage && source && pagesPlugin && info.manifest ? (
          <PageFolderMenu
            source={source}
            id={id}
            title={displayTitle(title)}
            doc={open.replica.doc}
            plugin={pagesPlugin}
            kind={info.manifest}
          />
        ) : null}
        <div className="menu-sep" role="separator" />
        <MenuItem
          icon="pin"
          data-command="note.pinQuickAccess"
          onClick={() => run('note.pinQuickAccess')}
        >
          {pinned ? 'Unpin from Quick Access' : 'Pin to Quick Access'}
        </MenuItem>
        {homepageShown ? (
          <MenuItem
            icon="home"
            data-command="note.setHomepage"
            onClick={() => run('note.setHomepage')}
          >
            Set as Homepage
          </MenuItem>
        ) : null}
        <MenuItem
          icon="windowNew"
          data-command="note.openInNewWindow"
          onClick={() => run('note.openInNewWindow')}
        >
          Open in New Window
        </MenuItem>
        {canOpenInBrowser ? (
          <MenuItem
            icon="globe"
            data-command="note.openInBrowser"
            onClick={() => run('note.openInBrowser')}
          >
            Open in Browser
          </MenuItem>
        ) : null}
        <MenuItem icon="folder" data-command="note.move" onClick={() => run('note.move')}>
          Move to Folder…
        </MenuItem>
        <MenuItem icon="trash" danger data-command="note.delete" onClick={() => run('note.delete')}>
          Move to Trash
        </MenuItem>
      </Menu>
    </div>
  );
  return (
    <>
      <AppBar title={displayTitle(title)} />
      {stripEnd ? createPortal(actions, stripEnd) : null}
      {permissions && isPage ? (
        <PagePermissionsDialog
          items={pageAccessItems(pageAsks(open.replica.doc), plugins.pageGrant(notebook, id))}
          onSave={(on) =>
            plugins.setPageGrant(notebook, id, grantOfItems(pageAsks(open.replica.doc), on))
          }
          onClose={() => setPermissions(false)}
        />
      ) : null}
      {pageDataOpen && isPage ? (
        <PageDataDialog
          title={displayTitle(title)}
          doc={open.replica.doc}
          onClose={() => setPageDataOpen(false)}
        />
      ) : null}
      <section
        ref={sectionRef}
        className="plugin-item"
        aria-label={displayTitle(title)}
        data-testid="plugin-item"
        data-kind={info.kind}
      >
        <div className="plugin-item-head">
          <Icon name={info.icon} size={18} />
          {renaming ? (
            <NameField
              label={`${info.name} Name`}
              title={title}
              onDone={(next) => {
                setRenaming(false);
                if (next !== null && next !== title) setTitle(open.replica.doc, next);
              }}
            />
          ) : (
            <h2 className="t-group-head" data-user-text="">
              {displayTitle(title)}
            </h2>
          )}
          {views.length > 1 && view ? (
            <div className="plugin-item-views">
              <Segmented
                name={viewsName}
                label="Show"
                testId="plugin-item-views"
                value={view}
                event="plugin.item.view"
                options={views.map((each) => ({
                  value: each.id,
                  label: each.title,
                  testId: `plugin-item-view-${each.id}`,
                }))}
                onChange={onView}
              />
            </div>
          ) : null}
        </div>
        <ItemColumns
          id={id}
          kind={info.kind}
          title={title}
          open={open}
          plugin={registry.get(info.pluginId) ?? null}
          noun={info.name.toLowerCase()}
          controlRef={panelRef}
          chat={isPage && info.on}
        >
          {children}
        </ItemColumns>
      </section>
    </>
  );
}

/** Rename: the heading becomes a field; Enter or leaving it saves, Escape keeps the name. */
function NameField({
  label,
  title,
  onDone,
}: {
  readonly label: string;
  readonly title: string;
  readonly onDone: (title: string | null) => void;
}) {
  const [name, setName] = useState(title);
  const [done, setDone] = useState(false);
  const finish = (save: boolean) => {
    if (done) return;
    setDone(true);
    onDone(save && name.trim() !== '' ? name.trim() : null);
  };
  return (
    <input
      className="input plugin-item-name t-group-head"
      aria-label={label}
      data-event="plugin.item.rename-field"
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
