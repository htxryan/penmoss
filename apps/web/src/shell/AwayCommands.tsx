import { useCommand } from '../commands';
import { graphPath } from '../graph';
import { JournalCommands } from '../journal';
import { navigate } from '../router';
import { JournalScope } from '../sources';
import { useActiveNotebook } from './use-active-notebook';
import { useNewNote } from './use-new-note';

/**
 * The commands that go somewhere or make something, while a full page stands in for the shell that
 * has them (Settings, A2051): New Note, New Base, Today's Note and the graph work from there too.
 * With no note open, a new one goes in the Primary Notebook.
 */
export function AwayCommands() {
  const { active, targetFolder } = useActiveNotebook(null);
  useNewNote(active, targetFolder);
  useCommand('app.graph', () => navigate(graphPath(null)));
  return (
    <JournalScope>
      <JournalCommands />
    </JournalScope>
  );
}
