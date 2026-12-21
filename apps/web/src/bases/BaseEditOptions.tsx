/**
 * Edit Options… dialog for a Select / Multi-select property, opened from a base table cell picker
 * (PEN-269, PEN-409).
 */
import { type PropertySchema, optionValuesOf } from '@penmoss/core/properties';
import { useNoteList, useNotes } from '../notes';
import { EditOptionsDialog } from '../properties';
import { useSource } from '../sources';
import { showToast } from '../toasts';
import { useWorkspace } from '../workspace';

export function BaseEditOptions({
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
