import { useContext, type ReactNode } from 'react';
import type { NoteDirectory } from '../../../src/notes/directory';
import type { Notes } from '../../../src/notes/service';
import type { GitSource } from '../../../src/sources/git-source';
import { SourceContext, type SourceScopeValue } from '../../../src/sources/hooks';
import type { Workspace } from '../../../src/workspace/service';

/** Test helper providing partial or full source services in the single `SourceContext`. */
export function SourceServices({
  source,
  notes,
  workspace,
  directory,
  children,
}: {
  source?: GitSource | null;
  notes?: Notes | null;
  workspace?: Workspace | null;
  directory?: NoteDirectory | null;
  children: ReactNode;
}) {
  const outer = useContext(SourceContext);
  const value: SourceScopeValue = {
    source: source !== undefined ? source : (outer?.source ?? null),
    notes: notes !== undefined ? notes : (source?.notes ?? outer?.notes ?? null),
    workspace:
      workspace !== undefined ? workspace : (source?.workspace ?? outer?.workspace ?? null),
    directory:
      directory !== undefined ? directory : (source?.directory ?? outer?.directory ?? null),
  };
  return <SourceContext.Provider value={value}>{children}</SourceContext.Provider>;
}
