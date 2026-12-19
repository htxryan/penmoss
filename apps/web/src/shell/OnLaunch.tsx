/**
 * What the main window opens at a launch (PEN-372, `on-launch.ts`), and the Homepage's commands:
 * Go to Homepage (the Go menu, the palette) and Set as Homepage (a note's ⋯ menu, the palette).
 */
import { useEffect, useRef, useState } from 'react';
import { useCommand } from '../commands/hooks';
import { featureOnIn } from '../plugins/features';
import { openPeriodic, today } from '../journal/journal';
import { lastOpenedNote, openedNotes } from '../notes/recent';
import { navigate, notePath, showPath } from '../router';
import { useSourcesState } from '../sources/hooks';
import { useListed } from '../sources/listed';
import { useEveryOpenNoteList } from '../sources/lists';
import { showToast } from '../toasts/toasts';
import { mainTabs } from '../tabs/controller';
import { useDevicePref } from './device-pref';
import { homepagePref, launchNotePref, launchStep, onLaunchPref } from './on-launch';

/**
 * Launched, or its window reopened, on the home page (A1030), the main window opens what On Launch
 * says, once the notebooks can tell: the tabs as they were, else the note this device opened last
 * (Last Session, in any notebook, T62 item 10); or Today's Note, the Homepage or a new note, in
 * the tab that shows it or a new one in front. Only at that start, so "Close the note" still
 * reaches home. A component of its own, so a change to any note's entry renders only this, never
 * the app (A1788).
 */
export function OnLaunch({ home }: { readonly home: boolean }) {
  const list = useEveryOpenNoteList();
  const sources = useSourcesState();
  const listed = useListed();
  // Read once: a change in Settings is for the next launch. A tab already showing the Homepage,
  // today's note or the new note is shown, else a new one in front of the restored tabs.
  const [start] = useState(() => ({
    choice: onLaunchPref.read(),
    launched: mainTabs()?.launchedHome ?? home,
    restored: mainTabs()?.restored === true,
  }));
  const done = useRef(false);

  useEffect(() => {
    if (done.current || !start.launched || !sources.loaded) return;
    // Without the Homepage plugin in the Primary Notebook, the last session (PEN-389); the
    // choice is kept for when it's on again.
    const choice = featureOnIn('homepage', sources.journal.id) ? start.choice : 'restore';
    const step = launchStep(choice, {
      homepage: homepagePref.read(),
      launchNote: launchNotePref.read(),
      listed,
      blank: (id) => {
        const entry = list.find((each) => each.id === id);
        return entry !== undefined && entry.title === '' && entry.excerpt === '';
      },
    });
    if (step.kind === 'wait') return;
    if (step.kind === 'restore') {
      // The tabs as they were (PEN-140, A1496); else the note opened last, once there is a list.
      if (start.restored) {
        done.current = true;
        return;
      }
      if (list.length === 0) return;
      done.current = true;
      const last = lastOpenedNote(list, openedNotes.read());
      if (last) navigate(notePath(last), { replace: true });
      return;
    }
    done.current = true;
    const journal = sources.journal;
    if (step.kind === 'note') {
      showPath(notePath(step.id));
    } else if (step.kind === 'today') {
      void openPeriodic(
        journal.notes,
        journal.workspace,
        'daily',
        today(journal.workspace.settings()).toString(),
        { inTab: true },
      );
    } else {
      // A new note in this device's Journal notebook, at its top level (A827), as New Note makes.
      const id = journal.notes.create(new Date(), { folderId: null });
      journal.workspace.registerNote(id, null);
      launchNotePref.write(id);
      showPath(notePath(id));
    }
  }, [list, sources, listed, start]);
  return null;
}

/**
 * Set as Homepage, in every window (`noteId`: the note on screen); Go to Homepage, in the main
 * window, whose tabs it opens in.
 */
export function HomepageCommands({
  noteId,
  main,
}: {
  readonly noteId: string | null;
  readonly main: boolean;
}) {
  const [homepage, setHomepage] = useDevicePref(homepagePref);
  const listed = useListed();
  useCommand(
    'app.homepage',
    () => {
      if (homepage) showPath(notePath(homepage));
    },
    () => main && homepage !== null && listed(homepage) === true,
  );
  useCommand(
    'note.setHomepage',
    () => {
      if (!noteId) return;
      setHomepage(noteId);
      showToast({
        text:
          onLaunchPref.read() === 'homepage'
            ? 'This is your Homepage now: Penmoss opens it at launch.'
            : 'This is your Homepage now. Settings → Note → On Launch can open it at launch.',
        tone: 'done',
        testId: 'homepage-set',
      });
    },
    () => noteId !== null,
  );
  return null;
}
