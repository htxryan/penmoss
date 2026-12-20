import {
  STATUS_BAR_SETTING,
  statusBarFieldsOf,
  storedFieldsOf,
  UNDER_TITLE_SETTING,
  underTitleFieldsOf,
  withField,
  type MetadataField,
} from '@penmoss/core/note-metadata';
import { useAppSettings } from '../sources/hooks';
import { usePluginNoteFields } from '../plugins/note-fields';

export interface NoteMetadataSettings {
  /** The fields under a note's title, in order. */
  readonly underTitle: readonly MetadataField[];
  /** The fields in the status bar, in order. */
  readonly statusBar: readonly MetadataField[];
  readonly setUnderTitle: (field: MetadataField, on: boolean) => void;
  readonly setStatusBar: (field: MetadataField, on: boolean) => void;
  /** The plugins' note fields on now (PEN-389), each by id with its label: Token Count's. */
  readonly pluginFields: readonly { readonly id: string; readonly title: string }[];
  /** Settings can change now: this device's copy is read (until then they are only defaults). */
  readonly canChange: boolean;
}

/**
 * Pinned metadata (T62 item 4): the fields under a note's title and in its status bar, from the
 * app's own settings (the Primary notebook's, as the sidebar's layout is).
 */
export function useNoteMetadataSettings(): NoteMetadataSettings {
  const { workspace, settings, loaded } = useAppSettings();
  const pluginFields = usePluginNoteFields();
  const ids = pluginFields.map((field) => field.id);
  // The settings now, not this render's: two quick changes must not undo each other.
  const setUnderTitle = (field: MetadataField, on: boolean) =>
    workspace.setSetting(
      UNDER_TITLE_SETTING,
      withField(storedFieldsOf(workspace.settings(), UNDER_TITLE_SETTING), field, on, ids),
    );
  const setStatusBar = (field: MetadataField, on: boolean) =>
    workspace.setSetting(
      STATUS_BAR_SETTING,
      withField(storedFieldsOf(workspace.settings(), STATUS_BAR_SETTING), field, on, ids),
    );
  return {
    underTitle: underTitleFieldsOf(settings, ids),
    statusBar: statusBarFieldsOf(settings, ids),
    setUnderTitle,
    setStatusBar,
    pluginFields,
    canChange: loaded,
  };
}
