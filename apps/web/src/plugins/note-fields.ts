/**
 * A note's facts that plugins work out (PEN-389): Token Count's `tokens`. Each shows with the
 * note's own facts (the Metadata tab, Under the Title, In the Status Bar) while its plugin is on
 * in the note's notebook.
 */
import { noteFieldPlugins } from '@penmoss/plugins';
import { useMemo } from 'react';
import type { GitSource } from '../sources/git-source';

import { askNoteField, pluginNoteFields } from './plugin-services';
import { plugins } from './service';
import { usePluginRegistry } from './use-plugins';

/** The plugins' note fields on in the notebook in scope, each by id with its label. */
export function usePluginNoteFields(): readonly { readonly id: string; readonly title: string }[] {
  const registry = usePluginRegistry();
  return useMemo(
    () =>
      noteFieldPlugins(registry.on()).map(({ field }) => ({ id: field.id, title: field.title })),
    [registry],
  );
}

/** What a note's counts ask of its notebook's plugins: their fields now, and each one's answer. */
export interface NoteFieldAsker {
  fields(): readonly { readonly id: string; readonly title: string }[];
  ask(id: string, text: string): Promise<string | null>;
  /** Called when plugins are turned on or off. */
  subscribe?(listener: () => void): () => void;
}

/** The note fields of `source`'s plugins that are on, asked through their service frames. */
export function noteFieldAsker(source: GitSource | null): NoteFieldAsker | undefined {
  if (!source) return undefined;
  return {
    fields: () => pluginNoteFields(source).map(({ id, title }) => ({ id, title })),
    ask: async (id, text) => {
      const field = pluginNoteFields(source).find((each) => each.id === id);
      return field ? askNoteField(source, field, text) : null;
    },
    subscribe: plugins.subscribe,
  };
}

