import { TEMPLATE_FOLDER_SETTING } from '@penmoss/core/templates';
import { Icon } from '@penmoss/ui/icons';
import { useId, useRef, useState } from 'react';
import { SettingRow } from '../pages/settings-rows';
import { SettingsHeader } from '../pages/SettingsHeader';
import { SourceScopeOr } from '../sources/context';
import { useSourcesState } from '../sources/hooks';
import { NotebookBadge } from '../sources/NotebookBadge';
import type { Source } from '../sources/registry';
import { FolderPicker } from '../workspace/FolderPicker';
import { useWorkspace, useWorkspaceState } from '../workspace/hooks';
import { folderChoices } from '../workspace/model';
import { useFolderTree } from '../workspace/tree';
import { templateFolderOf } from './templates';

/** What a template may hold, filled in when it's used (PEN-363); the Templater plugin adds more. */
const PLACEHOLDERS: ReadonlyArray<readonly [string, string]> = [
  ['{{title}}', 'The note’s title'],
  ['{{date}}', 'Today, 2026-12-17'],
  ['{{time}}', 'Now, 15:40'],
  ['{{date:dddd D MMMM}}', 'A date in your format'],
  ['{{time:h:mm A}}', 'A time in your format'],
  ['{{longDate}}, {{weekday}}, {{week}}', 'As in Daily Notes'],
];

/**
 * Settings → Templates (PEN-363): each notebook's Templates folder, whose notes are its templates
 * (kept in the notebook, so every device and agent has the same, A827), and what a template may
 * hold.
 */
export function TemplatesSettings() {
  const { all } = useSourcesState();
  const id = useId();
  return (
    <section
      className="settings-section"
      aria-labelledby={`${id}-h`}
      data-testid="templates-settings"
    >
      <SettingsHeader id={`${id}-h`} title="Templates" />
      <div className="settings-group">
        {all.map((source) => (
          <SourceScopeOr key={source.id} source={source}>
            <TemplatesFolderRow source={source} named={all.length > 1} />
          </SourceScopeOr>
        ))}
      </div>
      <div className="settings-group" data-testid="template-placeholders">
        <h3 className="t-group-head">Placeholders</h3>
        <dl className="template-placeholders">
          {PLACEHOLDERS.map(([code, meaning]) => (
            <div key={code} className="template-placeholder">
              <dt>
                <code>{code}</code>
              </dt>
              <dd className="t-help muted">{meaning}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function TemplatesFolderRow({
  source,
  named,
}: {
  readonly source: Source;
  readonly named: boolean;
}) {
  const workspace = useWorkspace();
  useWorkspaceState(); // re-render as folders and settings change (here or by sync)
  const tree = useFolderTree(true).tree;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const folderId = templateFolderOf(source);
  const choices = folderChoices(tree).filter((choice) => choice.id !== null);
  const path = folderId ? (choices.find((choice) => choice.id === folderId)?.path ?? null) : null;
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <SettingRow
      setting="templates-folder"
      label={
        named ? (
          <>
            <NotebookBadge source={source} decorative /> {source.name}
          </>
        ) : (
          'Templates Folder'
        )
      }
      labelId={`${id}-label`}
      testId="templates-folder-setting"
      data-notebook={source.id}
    >
      <button
        ref={button}
        id={`${id}-folder`}
        type="button"
        className="btn"
        data-ui="menu"
        data-testid="templates-folder-choose"
        data-event="settings.templates.folder"
        aria-haspopup="dialog"
        aria-labelledby={`${id}-label ${id}-folder`}
        onClick={() => setOpen(true)}
      >
        <Icon name="folder" size={14} />
        <span data-user-text="">{path ?? 'Choose Folder…'}</span>
      </button>
      {folderId ? (
        <button
          type="button"
          className="btn quiet"
          data-testid="templates-folder-clear"
          data-ui="item"
          data-event="settings.templates.clear"
          aria-label="No Templates Folder"
          title="No Templates Folder"
          onClick={() => workspace.setSetting(TEMPLATE_FOLDER_SETTING, undefined)}
        >
          Clear
        </button>
      ) : null}
      {open ? (
        <FolderPicker
          title={source.name}
          label="Templates Folder"
          placeholder="Templates folder…"
          action="Use"
          choices={choices}
          currentId={folderId ?? undefined}
          onClose={close}
          onChoose={(next) => {
            if (next) workspace.setSetting(TEMPLATE_FOLDER_SETTING, next);
            close();
          }}
        />
      ) : null}
    </SettingRow>
  );
}
