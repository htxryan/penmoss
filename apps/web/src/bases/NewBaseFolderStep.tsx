/**
 * Guided New Base folder picker step (PEN-274, PEN-409): reuses first-run's Pick Folder tree
 * showing each folder's note count.
 */
import { useId } from 'react';
import {
  ancestors,
  folderFilter,
  FolderRow,
  FolderTreeBar,
  type FolderTreeIds,
  type folderTreeShape,
  parents,
  treeRows,
} from '../first-run';

/** The Notes step's tree: the first run's Pick Folder, with its own ids (FolderTreeRows.tsx). */
const IDS: FolderTreeIds = {
  choose: 'base.new.folder',
  toggle: 'base.new.folder.toggle',
  open: 'base.new.folder.open',
  clearFilter: 'base.new.folder.clear-filter',
  expandAll: 'base.new.folder.expand-all',
  testId: 'new-base-folder',
};

const notesWord = (count: number) => `${count} ${count === 1 ? 'note' : 'notes'}`;

/** In a Folder: the first run's Pick Folder tree, each folder with how many notes it holds. */
export function FolderStep({
  shape,
  open,
  setOpen,
  query,
  setQuery,
  chosen,
  counts,
  notebookName,
  onChoose,
}: {
  readonly shape: ReturnType<typeof folderTreeShape>;
  readonly open: ReadonlySet<string>;
  readonly setOpen: (open: ReadonlySet<string>) => void;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly chosen: string;
  readonly counts: ReadonlyMap<string, number>;
  readonly notebookName: string;
  readonly onChoose: (path: string) => void;
}) {
  const id = useId();
  const { matches, shown } = folderFilter(shape, query, false);
  const rows = treeRows(shape, open, shown);
  const line = new Set(chosen ? [...ancestors(chosen), chosen] : []);
  const anyOpen = open.size > 0;
  if (shape.all.length === 0) {
    return <p className="nb-empty">This notebook has no folders yet.</p>;
  }
  return (
    <>
      <FolderTreeBar
        ids={IDS}
        query={query}
        onQuery={setQuery}
        anyOpen={anyOpen}
        filtered={shown !== null}
        onAll={() => setOpen(anyOpen ? new Set() : parents(shape))}
      />
      <div
        className="fr-ftree nb-tree"
        role="radiogroup"
        aria-label={`Folders in ${notebookName}`}
        data-testid="new-base-folder-tree"
      >
        {rows.map(({ path, depth }) => {
          const kids = shape.children.get(path)?.length ?? 0;
          const expanded = kids === 0 ? null : shown !== null || open.has(path);
          return (
            <FolderRow
              key={path}
              ids={IDS}
              radio={`${id}-folder`}
              path={path}
              guides={Array.from({ length: depth }, () => line.has(path))}
              chosen={chosen === path}
              onLine={line.has(path)}
              dim={query.trim() !== '' && !matches.has(path)}
              count={expanded === false ? kids : null}
              detail={notesWord(counts.get(path) ?? 0)}
              expanded={expanded}
              query={query.trim()}
              onToggle={() => {
                if (shown !== null) return;
                const next = new Set(open);
                if (next.has(path)) next.delete(path);
                else next.add(path);
                setOpen(next);
              }}
              onChoose={() => onChoose(path)}
            />
          );
        })}
        {shown !== null && rows.length === 0 ? (
          <div className="fr-ftree-none" data-testid="new-base-folder-none">
            <strong>No Folder Matches “{query.trim()}”</strong>
          </div>
        ) : null}
      </div>
    </>
  );
}
