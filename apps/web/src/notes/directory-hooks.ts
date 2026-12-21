import { useContext } from 'react';
import { SourceContext } from '../sources';
import type { NoteDirectory } from './directory';

/** The note registry for wikilinks (T16). */
export function useDirectory(): NoteDirectory {
  const directory = useContext(SourceContext)?.directory ?? null;
  if (!directory) throw new Error('useDirectory outside SourceScope');
  return directory;
}
