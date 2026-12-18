import {
  METADATA_FIELD_NAMES,
  METADATA_FIELDS,
  STATUS_BAR_FIELDS,
} from '@penmoss/core/note-metadata';
import { Icon } from '@penmoss/ui/icons';
import { useId } from 'react';
import { useKeys } from '../commands/hooks';
import { Kbd } from '../commands/Kbd';
import { AppPreview } from '../theme/AppPreview';
import { PreviewTabs } from '../theme/PreviewTabs';
import { TypeSpecimen } from '../theme/TypeSpecimen';
import { GroupHead, SettingRow, Switch } from '../pages/settings-rows';
import { useThemeState } from '../theme/hooks';
import { useNoteMetadataSettings } from './metadata-state';
import { NOTE_BAR_BUTTON_INFO, NOTE_BAR_BUTTONS, useNoteBar } from './note-bar';
import { NOTE_PANEL_MODES, useDefaultPanelMode } from './panel-mode';
import { useFullWidth } from './width';
import { SettingsHeader } from '../pages/SettingsHeader';
import { settingId } from '../pages/settings-index';
import { Segmented } from '../shell/Segmented';
import { GuidedNewBaseSetting } from '../bases/GuidedNewBaseSetting';
import { OnLaunchSettings } from '../shell/OnLaunchSetting';
import { LinkPreviewSettings } from './link-preview/LinkPreviewSetting';

/**
 * Settings → Note (PEN-146, the other half of Display, with Note Width and Note Panel from
 * Appearance): how a note is laid out, the buttons its title bar shows (A1134), and the details
 * under its title and in its status bar (T62 item 4), on the Settings tab; the note itself
 * (`AppPreview`, A1564), which redraws with them, on the Preview tab (`PreviewTabs`, A1633); and
 * whether New Base opens Guided New Base's steps (PEN-274, synced); and what a launch opens, and
 * the Homepage (PEN-372, this device's).
 */
export function NoteSettings() {
  const id = useId();
  const bar = useNoteBar();
  const metadata = useNoteMetadataSettings();
  return (
    <section
      className="settings-section note-settings settings-pane"
      aria-labelledby={`${id}-h`}
      data-testid="note-settings"
    >
      <SettingsHeader id={`${id}-h`} title="Note" />
      <PreviewTabs
        name="Note"
        testId="note-tabs"
        settings={
          <>
            <GroupHead id={`${id}-layout`}>Layout</GroupHead>
            <div className="settings-group" role="group" aria-labelledby={`${id}-layout`}>
              <NoteWidthSetting name={`${id}-width`} />
              <NotePanelSetting name={`${id}-panel`} />
            </div>

            <OnLaunchSettings id={id} />

            <LinkPreviewSettings id={id} />

            <GroupHead id={`${id}-bar`} scope>
              Title Bar Buttons
            </GroupHead>
            <div
              className="settings-group settings-group-two"
              role="group"
              aria-labelledby={`${id}-bar`}
              data-setting="title-bar-buttons"
              data-testid="note-bar-settings"
            >
              {NOTE_BAR_BUTTONS.map((button) => {
                const { icon, label, event } = NOTE_BAR_BUTTON_INFO[button];
                return (
                  <SettingRow
                    key={button}
                    setting={settingId(label)}
                    label={
                      <>
                        <Icon name={icon} size={14} />
                        {label}
                      </>
                    }
                    labelFor={`${id}-bar-${button}`}
                  >
                    <Switch
                      id={`${id}-bar-${button}`}
                      checked={bar.shows(button)}
                      disabled={!bar.canChange}
                      data-event={event}
                      data-testid={`display-note-bar-${button}`}
                      onChange={(event) => bar.set(button, event.target.checked)}
                    />
                  </SettingRow>
                );
              })}
            </div>
            <p className="settings-help">Each is also in the note’s ⋯ menu, which always shows.</p>

            <GroupHead id={`${id}-under`} scope>
              Under the Title
            </GroupHead>
            <div
              className="settings-chips"
              role="group"
              aria-labelledby={`${id}-under`}
              data-setting="under-the-title"
              data-testid="metadata-under-title"
            >
              {[
                ...METADATA_FIELDS.map((field) => ({ id: field, title: METADATA_FIELD_NAMES[field] })),
                ...metadata.pluginFields,
              ].map(({ id: field, title }) => (
                <Chip
                  key={field}
                  label={title}
                  checked={metadata.underTitle.includes(field)}
                  disabled={!metadata.canChange}
                  testId={`metadata-title-${field}`}
                  data-event="settings.note.under-title"
                  onChange={(on) => metadata.setUnderTitle(field, on)}
                />
              ))}
            </div>

            <GroupHead id={`${id}-status`} scope>
              In the Status Bar
            </GroupHead>
            <div
              className="settings-chips"
              role="group"
              aria-labelledby={`${id}-status`}
              data-setting="in-the-status-bar"
              data-testid="metadata-status-bar"
            >
              {[
                ...STATUS_BAR_FIELDS.map((field) => ({
                  id: field,
                  title: METADATA_FIELD_NAMES[field],
                })),
                ...metadata.pluginFields,
              ].map(({ id: field, title }) => (
                <Chip
                  key={field}
                  label={title}
                  checked={metadata.statusBar.includes(field)}
                  disabled={!metadata.canChange}
                  testId={`metadata-status-${field}`}
                  data-event="settings.note.status-bar"
                  onChange={(on) => metadata.setStatusBar(field, on)}
                />
              ))}
            </div>
            <p className="settings-help">
              The status bar shows only what cannot be edited there, so Tags stay under the title or
              in the Metadata tab. The save status always shows at its start.
            </p>

            <GroupHead id={`${id}-bases`}>Bases</GroupHead>
            <div className="settings-group" role="group" aria-labelledby={`${id}-bases`}>
              <GuidedNewBaseSetting />
            </div>
          </>
        }
        preview={
          <>
            {/* The note itself (A1564): its title bar, the details under its title, its width,
                its panel as it starts and its status bar, as these settings make them; as large
                as the page allows, since the tab is the larger view (A1633). */}
            <AppPreview sidebar={false} enlarged testId="note-preview" />
            {/* The note's text at its real size: its title, headings, text and code (A1582). */}
            <TypeSpecimen interfaceText={false} testId="note-type-specimen" />
          </>
        }
      />
    </section>
  );
}

/** A field turned on or off: a checkbox drawn as a chip. */
function Chip({
  label,
  checked,
  disabled,
  testId,
  onChange,
  'data-event': tracked,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly testId: string;
  readonly onChange: (on: boolean) => void;
  /** Its tracked id (PEN-137). */
  readonly 'data-event'?: string;
}) {
  return (
    <label className="settings-chip">
      <input
        type="checkbox"
        data-event={tracked ?? 'settings.note.field'}
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onChange={(event) => onChange(event.target.checked)}
      />
      {checked ? <Icon name="check" size={12} /> : null}
      <span>{label}</span>
    </label>
  );
}

/**
 * Note width (T41, A501): the theme's width, or the whole window. The note's Full Width button,
 * its command and its shortcut change the same setting.
 */
function NoteWidthSetting({ name }: { name: string }) {
  const [full, setFull] = useFullWidth();
  const { theme } = useThemeState();
  const keys = useKeys('note.fullWidth');
  const id = useId();
  const themes = `The Theme’s (${theme.editorWidth} rem)`;
  return (
    <SettingRow
      setting="note-width"
      label="Note Width"
      scope
      labelId={`${id}-l`}
      help={
        <>
          Also the Full Width button above a note
          {keys[0] ? (
            <>
              {' '}
              and <Kbd combo={keys[0]} />
            </>
          ) : null}
          .
        </>
      }
      testId="note-width-setting"
    >
      <Segmented
        name={name}
        labelledBy={`${id}-l`}
        value={full ? 'full' : 'theme'}
        options={[
          { value: 'theme', label: themes },
          { value: 'full', label: 'Full Window', icon: 'widthFull' },
        ]}
        event="settings.note.width"
        onChange={(width) => setFull(width === 'full')}
      />
    </SettingRow>
  );
}

/**
 * Note Panel (T53 item 9, A985): whether a note's panel starts open or closed until the note's
 * own tab icons open or close it, which each note then remembers. This device's own, so it works
 * signed out too.
 */
function NotePanelSetting({ name }: { name: string }) {
  const [mode, setMode] = useDefaultPanelMode();
  const id = useId();
  return (
    <SettingRow
      setting="note-panel"
      label="Note Panel"
      labelId={`${id}-l`}
      scope
      help="How a note’s panel starts: backlinks, outline, comments and details beside the note. Each note then remembers its own."
      testId="note-panel-setting"
    >
      <Segmented
        name={name}
        labelledBy={`${id}-l`}
        value={mode}
        options={NOTE_PANEL_MODES.map((item) => ({ value: item.mode, label: item.label }))}
        event="settings.note.panel-mode"
        onChange={setMode}
      />
    </SettingRow>
  );
}
