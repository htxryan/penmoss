import {
  RECENT_COUNT_MAX,
  RECENT_COUNT_MIN,
  SIDEBAR_SECTION_NAMES,
  type SidebarSection,
} from '@penmoss/core/sidebar-layout';
import { Icon } from '@penmoss/ui/icons';
import { useId, type CSSProperties } from 'react';
import { PreviewCommands } from '../commands/CommandsRoot';
import { GroupHead, SettingRow, Switch } from '../pages/settings-rows';
import { PreviewTabs } from '../theme/PreviewTabs';
import { useSidebarDisplay } from './display';
import { usePaneSize } from './pane-widths';
import { useReorder } from './reorder';
import { PreviewSidebarBody } from './SidebarBody';
import { useSidebarLayout, type SidebarLayout } from './sidebar-layout-state';
import { SHORTCUTS } from './sidebar-shortcuts';
import { SettingsHeader } from '../pages/SettingsHeader';
import { settingId } from '../pages/settings-index';
import { counted } from '@penmoss/core/words';

/** The shortcuts a switch hides: all but Search, which always shows (A576). */
const ITEMS = SHORTCUTS.flatMap(({ item, label, icon }) => (item ? [{ item, label, icon }] : []));

/** A section's row id for Search Settings: its name's, but Tags is the shortcut's too. */
const sectionSetting = (section: SidebarSection) =>
  section === 'tags' ? 'tags-section' : settingId(SIDEBAR_SECTION_NAMES[section]);

/**
 * Settings → Sidebar (PEN-146, half of what Display was): the shortcuts in the sidebar's row of
 * icons and its collapsed rail (T42, A576; Search always shows), and its sections (T53 item 8,
 * A983): which show, in what order (dragged by a row's handle, or Alt+↑ and Alt+↓ in the row),
 * how many notes Recent Notes shows and whether Quick Access names each note's notebook. The
 * sidebar itself, on the Preview tab (A1564, A1633), hides and moves with the switches. Synced
 * through the Primary Notebook (A827).
 */
export function SidebarSettings() {
  const display = useSidebarDisplay();
  const layout = useSidebarLayout();
  const id = useId();
  return (
    <section
      className="settings-section sidebar-settings settings-pane"
      aria-labelledby={`${id}-h`}
      data-testid="settings-sidebar"
    >
      <SettingsHeader id={`${id}-h`} title="Sidebar" />
      <PreviewTabs
        name="Sidebar"
        testId="sidebar-tabs"
        settings={
          <>
            <GroupHead id={`${id}-shortcuts`} scope>
              Shortcuts
            </GroupHead>
            <div
              className="settings-group"
              role="group"
              aria-labelledby={`${id}-shortcuts`}
              data-testid="display-settings"
            >
              <SettingRow
                setting="search"
                label={
                  <>
                    <Icon name="search" size={14} />
                    Search
                  </>
                }
                help={<span id={`${id}-search`}>Always shown</span>}
              >
                <Switch
                  checked
                  disabled
                  aria-describedby={`${id}-search`}
                  aria-label="Search"
                  data-event="settings.sidebar.item.search"
                />
              </SettingRow>
              {ITEMS.map(({ item, label, icon }) => (
                <SettingRow
                  key={item}
                  setting={settingId(label)}
                  label={
                    <>
                      <Icon name={icon} size={14} />
                      {label}
                    </>
                  }
                  labelFor={`${id}-${item}`}
                >
                  <Switch
                    id={`${id}-${item}`}
                    checked={display.shows(item)}
                    disabled={!display.canChange}
                    data-testid={`display-${item}`}
                    data-event="settings.sidebar.item"
                    onChange={(event) => display.set(item, event.target.checked)}
                  />
                </SettingRow>
              ))}
            </div>
            <p className="settings-help">
              New Note, Settings, Feedback and Trash are always on the sidebar. A hidden shortcut
              still works from its keys and the command palette.
            </p>

            <SectionSettings layout={layout} />
          </>
        }
        preview={
          <>
            <p className="settings-help" data-testid="sidebar-preview-caption">
              The sidebar as the app draws it, at its own width. Change it on Settings.
            </p>
            <SidebarPreview layout={layout} />
          </>
        }
      />
    </section>
  );
}

/** The sections, in the sidebar's order, each with its switch and its own options. */
function SectionSettings({ layout }: { readonly layout: SidebarLayout }) {
  const id = useId();
  const reorder = useReorder({
    ids: layout.order,
    type: 'application/x-penmoss-settings-section',
    disabled: !layout.canChange,
    onMove: (section, index) => layout.move(section, index),
    describe: (section, index, total) =>
      `${SIDEBAR_SECTION_NAMES[section]} moved to ${index + 1} of ${total}.`,
  });
  return (
    <>
      <GroupHead id={`${id}-h`} scope hint="Drag, or Alt+↑ and Alt+↓, to reorder">
        Sections
      </GroupHead>
      <ol
        className="settings-group settings-reorder"
        aria-labelledby={`${id}-h`}
        data-testid="section-settings"
      >
        {layout.order.map((section, index) => {
          const name = SIDEBAR_SECTION_NAMES[section];
          return (
            <li key={section} className="settings-reorder-item" {...reorder.rowProps(section)}>
              <SettingRow
                setting={sectionSetting(section)}
                label={name}
                labelFor={`${id}-${section}`}
                lead={
                  <button
                    type="button"
                    className="icon-btn settings-grip"
                    data-ui="item"
                    data-event="settings.sidebar.section.move"
                    aria-label={`Move ${name}, ${index + 1} of ${layout.order.length}`}
                    aria-description="Drag, or press Alt and the up or down arrow"
                    data-tip={`Drag to Move ${name}`}
                    data-testid={`display-section-move-${section}`}
                    disabled={!layout.canChange}
                    {...reorder.handleProps(section)}
                  >
                    <Icon name="grip" size={14} />
                  </button>
                }
                help={
                  section === 'quickAccess' ? (
                    <QuickAccessNotebook layout={layout} />
                  ) : section === 'recent' ? (
                    `Shows ${counted(layout.recentCount, 'note')}`
                  ) : undefined
                }
              >
                {section === 'recent' ? <RecentCount layout={layout} /> : null}
                <Switch
                  id={`${id}-${section}`}
                  checked={!layout.hidden.has(section)}
                  disabled={!layout.canChange}
                  data-testid={`display-section-${section}`}
                  data-event="settings.sidebar.section.show"
                  onChange={(event) => layout.setHidden(section, !event.target.checked)}
                />
              </SettingRow>
            </li>
          );
        })}
      </ol>
      <p className="sr-only" role="status" data-testid="section-move-said">
        {reorder.said}
      </p>
    </>
  );
}

/** Show Notebook Names, under Quick Access (A984). */
function QuickAccessNotebook({ layout }: { readonly layout: SidebarLayout }) {
  return (
    <label className="settings-suboption" data-setting="show-notebook-names">
      <input
        type="checkbox"
        data-event="settings.sidebar.show-notebook-names"
        checked={layout.quickAccessNotebook}
        disabled={!layout.canChange}
        data-testid="quick-access-notebook"
        onChange={(event) => layout.setQuickAccessNotebook(event.target.checked)}
      />
      <span>Show Notebook Names</span>
    </label>
  );
}

/** How many notes Recent Notes shows, 1 to 50, a − and + stepper as on Android. */
function RecentCount({ layout }: { readonly layout: SidebarLayout }) {
  const count = layout.recentCount;
  const step = (by: number) =>
    layout.setRecentCount(Math.min(RECENT_COUNT_MAX, Math.max(RECENT_COUNT_MIN, count + by)));
  return (
    <span className="settings-stepper" role="group" aria-label="Notes in Recent Notes">
      <button
        type="button"
        className="btn quiet"
        data-ui="item"
        data-event="settings.sidebar.recent-count.fewer"
        aria-label="Fewer Recent Notes"
        data-tip="Fewer"
        data-testid="recent-count-fewer"
        disabled={!layout.canChange || count <= RECENT_COUNT_MIN}
        onClick={() => step(-1)}
      >
        <Icon name="minus" size={14} />
      </button>
      <output className="settings-stepper-value" aria-live="polite" data-testid="recent-count">
        {count}
      </output>
      <button
        type="button"
        className="btn quiet"
        data-ui="item"
        data-event="settings.sidebar.recent-count.more"
        aria-label="More Recent Notes"
        data-tip="More"
        data-testid="recent-count-more"
        disabled={!layout.canChange || count >= RECENT_COUNT_MAX}
        onClick={() => step(1)}
      >
        <Icon name="plus" size={14} />
      </button>
    </span>
  );
}

/**
 * The sidebar itself (A1564): the main window's `SidebarBody`, New Note, the shortcuts and the
 * sections in order with their notes, notebooks, calendar and tags, as this device's settings
 * show it, at its real size and the width it has in the window (the Preview tab is the larger
 * view, A1633). Inert: nothing in it can be clicked, focused or read out, and its commands are
 * registered apart (`PreviewCommands`).
 */
function SidebarPreview({ layout }: { readonly layout: SidebarLayout }) {
  const [width] = usePaneSize('sidebar');
  return (
    <PreviewCommands>
      <div
        className="settings-preview settings-sidebar-preview"
        data-testid="sidebar-preview"
        style={{ '--settings-sidebar-width': `${width}rem` } as CSSProperties}
        inert
        aria-hidden="true"
      >
        <div className="sidebar">
          <PreviewSidebarBody layout={layout} />
        </div>
      </div>
    </PreviewCommands>
  );
}
