import { filterTemplates, type TemplateEntry } from '@penmoss/core/templates';
import { Icon } from '@penmoss/ui/icons';
import { useMemo, useState } from 'react';
import { useTrackedDialog } from '../analytics/dialog';
import { DialogClose } from '../shell/DialogClose';
import { ModalOverlay } from '../shell/ModalOverlay';
import { PickerField, PickerListbox } from '../shell/picker';
import { usePickerList } from '../shell/picker-list';

/**
 * New Note from Template… and Insert Template… (PEN-363): the notebook's templates, found as you
 * type, as the Move to Folder picker finds folders. With no Templates folder chosen, it says so
 * and offers Choose Templates Folder…, which opens Settings → Templates. Settings → Templates'
 * Add Folder Template… picks a folder's template with it too (`folder`, titled `label`).
 */
export function TemplatePicker({
  mode,
  label: named,
  templates,
  hasFolder,
  onChoose,
  onChooseFolder,
  onClose,
}: {
  readonly mode: 'new' | 'insert' | 'folder';
  /** The dialog's name when picking a folder's template. */
  readonly label?: string;
  readonly templates: readonly TemplateEntry[];
  /** Whether the notebook has a Templates folder (an empty one lists nothing). */
  readonly hasFolder: boolean;
  readonly onChoose: (template: TemplateEntry) => void;
  readonly onChooseFolder: () => void;
  readonly onClose: () => void;
}) {
  const dialog =
    mode === 'new' ? 'newFromTemplate' : mode === 'insert' ? 'insertTemplate' : 'folderTemplate';
  const tracked = useTrackedDialog(dialog);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const items = useMemo(() => filterTemplates(templates, query), [templates, query]);
  const choose = (template: TemplateEntry | undefined) => {
    if (!template) return;
    tracked.done();
    onChoose(template);
  };
  const picker = usePickerList({
    items,
    active,
    setActive,
    onChoose: (index) => choose(items[index]),
    onClose,
  });
  const label =
    mode === 'new'
      ? 'New Note from Template'
      : mode === 'insert'
        ? 'Insert Template'
        : (named ?? 'Folder Template');
  return (
    <ModalOverlay
      testId="template-picker"
      className="palette template-picker"
      label={label}
      onClose={onClose}
    >
      <div className="dlg-search">
        <PickerField
          dialog={dialog}
          picker={picker}
          aria-label="Template"
          placeholder={
            mode === 'new'
              ? 'New note from template…'
              : mode === 'insert'
                ? 'Insert template…'
                : 'Template for new notes…'
          }
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
        />
        <DialogClose label={`Close ${label}`} onClose={onClose} />
      </div>
      <PickerListbox picker={picker} label="Templates">
        {!hasFolder ? (
          <div className="dlg-empty template-empty" role="status">
            <p>No Templates folder yet.</p>
            <button
              type="button"
              className="btn"
              data-testid="template-choose-folder"
              data-ui="item"
              data-event="template-picker.choose-folder"
              onClick={onChooseFolder}
            >
              Choose Templates Folder…
            </button>
          </div>
        ) : items.length === 0 ? (
          <p className="dlg-empty" role="status">
            {templates.length === 0 ? (
              'No templates yet: add a note to the Templates folder.'
            ) : (
              <>No template matches “{query}”</>
            )}
          </p>
        ) : (
          items.map((template, index) => (
            <div
              key={template.id}
              {...picker.optionProps(index)}
              className="opt"
              data-testid="template-option"
              data-event="template-picker.choose"
              onClick={() => choose(template)}
            >
              <span className="oic" aria-hidden="true">
                <Icon name="file" size={14} />
              </span>
              <span className="ot" data-user-text="">
                {template.title}
              </span>
              {template.folder ? (
                <span className="os t-meta" data-user-text="">
                  {template.folder}
                </span>
              ) : null}
            </div>
          ))
        )}
      </PickerListbox>
      <div className="dlg-foot" aria-hidden="true">
        <span className="keys">
          <kbd>↑</kbd>
          <kbd>↓</kbd>
        </span>
        Choose
        <span className="keys">
          <kbd>↵</kbd>
        </span>
        {mode === 'new' ? 'Create' : mode === 'insert' ? 'Insert' : 'Use'}
        <span className="grow" />
        <span className="keys">
          <kbd>Esc</kbd>
        </span>
        Cancel
      </div>
    </ModalOverlay>
  );
}
