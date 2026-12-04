/**
 * A base's page (PEN-27): its name and its views. The Table, Board and Cards, and the tools
 * around them, come with T6 and T7.
 */
import { readBase } from '@penmoss/model/base';
import { readTitle } from '@penmoss/model/note';
import { displayTitle } from '@penmoss/core/titles';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useNotes } from '../notes/hooks';
import type { OpenNote } from '../notes/open-note';
import { AppBar } from '../shell/AppBar';

export function BaseRoute({ id }: { readonly id: string }) {
  const notes = useNotes();
  const [open, setOpen] = useState<OpenNote | null>(null);
  useEffect(() => {
    const note = notes.openNote(id);
    let live = true;
    void note.ready.then(() => {
      if (live) setOpen(note);
    });
    return () => {
      live = false;
      note.close();
    };
  }, [notes, id]);
  const read = () =>
    open ? JSON.stringify([readTitle(open.replica.doc), readBase(open.replica.doc)]) : '';
  const subscribe = (listener: () => void) => {
    if (!open) return () => undefined;
    open.replica.doc.on('update', listener);
    return () => open.replica.doc.off('update', listener);
  };
  const state = useSyncExternalStore(subscribe, read, read);
  if (!open || !state) {
    return (
      <p className="graph-loading" role="status">
        <span className="spinner" aria-hidden="true" />
        Opening the base…
      </p>
    );
  }
  const [title, base] = JSON.parse(state) as [string, ReturnType<typeof readBase>];
  return (
    <>
      <AppBar title={displayTitle(title)} />
      <section className="base-page" data-testid="base-page">
        <h2 className="t-page-title">{displayTitle(title)}</h2>
        <ul aria-label="Views">
          {base.views.map((view) => (
            <li key={view.id}>{view.name}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
