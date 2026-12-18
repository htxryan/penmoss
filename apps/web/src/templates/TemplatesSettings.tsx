import {
  folderTemplateSetting,
  folderTemplatesOf,
  TEMPLATE_FOLDER_SETTING,
  type TemplateEntry,
} from '@penmoss/core/templates';
import { Icon } from '@penmoss/ui/icons';
import { useId, useRef, useState } from 'react';
import { GroupHead, SettingRow } from '../pages/settings-rows';
import { SettingsHeader } from '../pages/SettingsHeader';
import { SourceScopeOr } from '../sources/context';
import { useSourcesState } from '../sources/hooks';
import { NotebookBadge } from '../sources/NotebookBadge';
import type { Source } from '../sources/registry';
import { FolderPicker } from '../workspace/FolderPicker';
import { useWorkspace, useWorkspaceState } from '../workspace/hooks';
import { folderChoices } from '../workspace/model';
import { useFolderTree } from '../workspace/tree';
import { thisDevice } from '../theme/device-only';
import { TemplatePicker } from './TemplatePicker';
import { listTemplates, templateFolderOf } from './templates';

/** What a template may hold, filled in when it's used (PEN-363); the Templater plugin adds more. */
const PLACEHOLDERS: ReadonlyArray<readonly [string, string]> = [
  ['{{title}}', 'The note’s title'],
  ['{{date}}', 'Today’s date'],
  ['{{time}}', 'Now'],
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
      <GroupHead
        id={`${id}-folders`}
        hint="A new note in the folder, or a folder inside it, starts from its template"
      >
        Folder Templates
      </GroupHead>
      <div
        className="settings-group"
        role="group"
        aria-labelledby={`${id}-folders`}
        data-testid="folder-templates"
      >
        {all.map((source) => (
          <SourceScopeOr key={source.id} source={source}>
            <FolderTemplateRows source={source} named={all.length > 1} />
          </SourceScopeOr>
        ))}
      </div>
      <GroupHead id={`${id}-placeholders`}>Placeholders</GroupHead>
      <div
        className="settings-group"
        role="group"
        aria-labelledby={`${id}-placeholders`}
        data-testid="template-placeholders"
      >
        {PLACEHOLDERS.map(([code, meaning]) => (
          // A row as SettingRow draws one, but not a setting: Search Settings never lists it.
          <div key={code} className="settings-row">
            <div className="settings-row-text">
              <code className="settings-row-label">{code}</code>
              <span className="settings-row-help">{meaning}</span>
            </div>
          </div>
        ))}
      </div>
      <p className="settings-help">
        The Templater plugin adds prompts, the cursor and dates to come.
      </p>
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

/**
 * One notebook's Folder Templates (PEN-363): a row for each folder with a template, its Remove,
 * and Add Folder Template…, which picks the folder and then the template.
 */
function FolderTemplateRows({
  source,
  named,
}: {
  readonly source: Source;
  readonly named: boolean;
}) {
  const workspace = useWorkspace();
  useWorkspaceState(); // re-render as folders, notes and settings change (here or by sync)
  const tree = useFolderTree(true).tree;
  const [step, setStep] = useState<'folder' | { readonly folderId: string } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const choices = folderChoices(tree).filter((choice) => choice.id !== null);
  const templates = listTemplates(source);
  const titleOf = (templateId: string) =>
    templates.find((template) => template.id === templateId)?.title ?? null;
  const pathOf = (folderId: string) =>
    choices.find((choice) => choice.id === folderId)?.path ?? null;
  const rows = folderTemplatesOf(workspace.settings());
  const close = () => {
    setStep(null);
    button.current?.focus();
  };
  const choose = (template: TemplateEntry) => {
    if (step && step !== 'folder') {
      workspace.setSetting(folderTemplateSetting(step.folderId), template.id);
    }
    close();
  };
  return (
    <>
      {rows.map((row) => {
        const path = pathOf(row.folderId);
        const title = titleOf(row.templateId);
        return (
          <div
            key={row.folderId}
            className="settings-row"
            data-testid="folder-template"
            data-folder={row.folderId}
          >
            <div className="settings-row-text">
              <span className="settings-row-label" data-user-text="">
                {path ?? `A folder ${thisDevice()} doesn’t have`}
              </span>
              <span className="settings-row-help" data-user-text="">
                {title !== null
                  ? `Starts from “${title || 'Untitled'}”`
                  : 'A template that’s no longer in Templates'}
              </span>
            </div>
            <div className="settings-row-control">
              <button
                type="button"
                className="btn quiet"
                data-ui="item"
                data-testid="folder-template-remove"
                data-event="settings.templates.folder-template-remove"
                aria-label={`Remove ${path ?? 'Folder'}’s Template`}
                onClick={() => workspace.setSetting(folderTemplateSetting(row.folderId), undefined)}
              >
                Remove
              </button>
            </div>
          </div>
        );
      })}
      <SettingRow
        setting="folder-templates"
        label={
          named ? (
            <>
              <NotebookBadge source={source} decorative /> {source.name}
            </>
          ) : rows.length === 0 ? (
            'No folder has a template yet'
          ) : (
            'Another Folder'
          )
        }
        labelId={`${id}-label`}
        testId="folder-templates-setting"
        data-notebook={source.id}
      >
        <button
          ref={button}
          id={`${id}-add`}
          type="button"
          className="btn"
          data-ui="menu"
          data-testid="folder-template-add"
          data-event="settings.templates.folder-template-add"
          aria-haspopup="dialog"
          aria-labelledby={`${id}-label ${id}-add`}
          disabled={templates.length === 0}
          title={templates.length === 0 ? 'Add a note to the Templates folder first' : undefined}
          onClick={() => setStep('folder')}
        >
          <Icon name="plus" size={14} />
          <span>Add Folder Template…</span>
        </button>
      </SettingRow>
      {step === 'folder' ? (
        <FolderPicker
          title={source.name}
          label="Folder Template"
          placeholder="Folder…"
          action="Next"
          choices={choices}
          currentId={undefined}
          onClose={close}
          onChoose={(next) => {
            if (next) setStep({ folderId: next });
            else close();
          }}
        />
      ) : step ? (
        <TemplatePicker
          mode="folder"
          label={`Template for “${pathOf(step.folderId) ?? 'Folder'}”`}
          templates={templates}
          hasFolder
          onChoose={choose}
          onChooseFolder={close}
          onClose={close}
        />
      ) : null}
    </>
  );
}
