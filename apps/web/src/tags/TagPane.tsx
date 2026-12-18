import { Icon } from '@penmoss/ui/icons';
import { normaliseTag, tagTree, type TagNode } from '@penmoss/core/tags';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useNoteList } from '../notes/hooks';
import { useItemIcon } from '../plugins/item-icons';
import { IconValue } from '../plugins/ItemIcons';
import { useStoredCollapse } from '../shell/collapsed';
import { useShowTag } from '../search/show-tag';
import { SectionHead } from '../shell/SectionHead';
import { linkHandler } from '../router';
import { notesText, renameProblem } from './manage';
import { useTagChanges } from './tag-changes';
import { TagDoneToast, type TagDone } from './TagDoneToast';
import { counted } from '@penmoss/core/words';

/** Whether the Tags panel is collapsed on this device (T51, A934). */
export const TAGS_COLLAPSED_KEY = 'penmoss.sidebar.tags';

/**
 * The tag pane (T18): every tag in the notes on this device, nested by `/`,
 * with how many notes carry it (or a tag under it). Choosing a tag opens
 * Search on its notes (finding 9 of Ryan's review of #192); Rename changes the tag in every note
 * that has it, and merges when the new name is already a tag, by the Tags page's rules and with
 * its Undo (A1508). Built from the local replica, so it
 * works offline, and it follows other devices as catch-up sync brings their
 * changes in.
 */
export function TagPane({ tools }: { readonly tools?: ReactNode } = {}) {
  const list = useNoteList();
  const showTag = useShowTag();
  const tree = useMemo(() => tagTree(list.map((entry) => entry.tags)), [list]);
  const known = useMemo(() => new Set(list.flatMap((entry) => entry.tags)), [list]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [done, setDone] = useState<TagDone | null>(null);
  const closeDone = useCallback(() => setDone(null), []);
  const [collapsed, toggleCollapsed] = useStoredCollapse(TAGS_COLLAPSED_KEY);

  const expanded = (tag: string) => open.has(tag);

  const toggle = (tag: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });

  const rows = (nodes: readonly TagNode[], depth: number) =>
    nodes.map((node) => (
      <li key={node.tag} className="tag-item">
        <div className="tag-row" style={{ ['--depth' as string]: depth }}>
          {node.children.length > 0 ? (
            <button
              type="button"
              className="twisty"
              data-ui="item"
              data-event={expanded(node.tag) ? 'tags.pane.collapse' : 'tags.pane.expand'}
              data-open={expanded(node.tag) ? 'true' : 'false'}
              aria-expanded={expanded(node.tag)}
              aria-label={`${expanded(node.tag) ? 'Collapse' : 'Expand'} #${node.tag}`}
              onClick={() => toggle(node.tag)}
            >
              <Icon name="chevR" size={12} className="chevron" />
            </button>
          ) : (
            <span className="twisty" data-empty="" aria-hidden="true" />
          )}
          <button
            type="button"
            className="tag-name"
            data-ui="item"
            data-event="tags.pane.show"
            aria-label={`#${node.tag}, ${counted(node.count, 'note')}`}
            data-tip={`Show Notes Tagged #${node.tag}`}
            onClick={() => showTag(node.tag)}
          >
            <TagMark tag={node.tag} />
            {/* A tag is the person's word, as they typed it: never Title Cased (the UI audit). */}
            <span className="tag-label" data-user-text="">
              {node.name}
            </span>
            <span className="count">{node.count}</span>
          </button>
          <button
            type="button"
            className="tag-edit"
            data-ui="item"
            data-event="tags.pane.rename"
            aria-label={`Rename #${node.tag}`}
            data-tip="Rename or Merge"
            onClick={() => setRenaming(renaming === node.tag ? null : node.tag)}
          >
            <Icon name="pencil" size={14} />
          </button>
        </div>
        {renaming === node.tag ? (
          <RenameTag
            from={node.tag}
            known={known}
            onDone={(changed) => {
              setRenaming(null);
              if (changed) setDone(changed);
            }}
          />
        ) : null}
        {node.children.length > 0 && expanded(node.tag) ? (
          <ul className="tag-tree" role="list">
            {rows(node.children, depth + 1)}
          </ul>
        ) : null}
      </li>
    ));

  return (
    <section
      className="tag-pane"
      aria-labelledby="tag-pane-heading"
      data-testid="tag-pane"
      data-collapsed={collapsed ? 'true' : undefined}
    >
      {/* The sections' title row, remembered on this device (T51, A934; A988). */}
      <SectionHead
        name="Tags"
        data-event="sidebar.tags.toggle"
        nameId="tag-pane-heading"
        collapsed={collapsed}
        onToggle={toggleCollapsed}
        controls="tag-pane-body"
        tools={tools}
        testId="tag-pane-toggle"
      />
      {collapsed ? null : tree.length === 0 ? (
        <p id="tag-pane-body" className="tag-empty muted">
          No tags
        </p>
      ) : (
        <ul id="tag-pane-body" className="tag-tree" role="list">
          {rows(tree, 0)}
        </ul>
      )}
      <TagDoneToast done={done} onClose={closeDone} />
    </section>
  );
}

function RenameTag({
  from,
  known,
  onDone,
}: {
  from: string;
  known: ReadonlySet<string>;
  onDone: (done: TagDone | null) => void;
}) {
  const [value, setValue] = useState(from);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // Braces: Chrome's scrollIntoView returns a promise, which an effect must not return.
    void form.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const to = normaliseTag(value);
  const merge = to !== null && to !== from && known.has(to);
  const change = useTagChanges();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (to === from) return onDone(null);
    const problem = renameProblem(from, value);
    // The Tags page's rules (renameProblem): a name with no tag in it has one.
    if (problem || !to) {
      setError(problem);
      return;
    }
    setBusy(true);
    change([{ from, to }], (n) =>
      merge
        ? `Merged #${from} into #${to} in ${notesText(n)}.`
        : `Renamed #${from} to #${to} in ${notesText(n)}.`,
    )
      .then(onDone)
      .catch((caught: unknown) => {
        setBusy(false);
        setError(caught instanceof Error ? caught.message : String(caught));
      });
  };

  return (
    <form ref={form} className="tag-rename" onSubmit={submit}>
      <input
        className="input"
        aria-label={`New name for #${from}`}
        value={value}
        autoFocus
        onChange={(event) => {
          setError(null);
          setValue(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onDone(null);
          }
        }}
      />
      <div className="tag-rename-actions">
        <button
          type="submit"
          className="btn primary"
          data-ui="submit"
          data-event="tags.pane.rename.submit"
          disabled={busy}
        >
          {merge ? 'Merge' : 'Rename'}
        </button>
        <button
          type="button"
          className="btn quiet"
          data-ui="dismiss"
          data-event="tags.pane.rename.cancel"
          onClick={() => onDone(null)}
        >
          Cancel
        </button>
      </div>
      {merge ? <p className="muted">#{to} exists: its notes and these will share it.</p> : null}
      {error ? (
        <p className="kb-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * The Tags page (PEN-68) from the Tags section's title row, first among its tools: where each
 * tag's description is written.
 */
export function TagsPageLink({ current }: { readonly current: boolean }) {
  return (
    <a
      className="icon-btn"
      data-ui="item"
      href="/tags"
      data-command="app.tags"
      aria-label="Open the Tags Page"
      aria-current={current ? 'page' : undefined}
      data-tip="Open the Tags Page"
      data-testid="open-tags-page"
      onClick={linkHandler('/tags')}
    >
      <Icon name="list" size={14} />
    </a>
  );
}

/** A tag's mark before its name: the icon set on it (PEN-371), or #. */
function TagMark({ tag }: { readonly tag: string }) {
  const icon = useItemIcon('tag', tag);
  return icon ? (
    <IconValue value={icon} size={12} className="tag-hash" />
  ) : (
    <span className="tag-hash" aria-hidden="true">
      #
    </span>
  );
}
