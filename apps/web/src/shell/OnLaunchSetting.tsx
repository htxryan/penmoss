/**
 * Settings → Note → On Launch (PEN-372): what Penmoss opens at a launch on this device, and the
 * Homepage, chosen from Quick Open's list (Choose…) or a note's ⋯ menu (Set as Homepage).
 */
import { useId, useState } from 'react';
import { Palette } from '../commands/Palette';
import { displayTitle } from '../notes/list';
import { openedNotes, recentNotes } from '../notes/recent';
import { GroupHead, SettingRow } from '../pages/settings-rows';
import { useEveryOpenNoteList } from '../sources/lists';
import { useListed } from '../sources/listed';
import { useDevicePref } from './device-pref';
import { homepagePref, ON_LAUNCH_CHOICES, onLaunchPref } from './on-launch';
import { useFeatureOn } from '../plugins/features';
import { Segmented } from './Segmented';

export function OnLaunchSettings({ id }: { readonly id: string }) {
  const [choice, setChoice] = useDevicePref(onLaunchPref);
  const [homepage, setHomepage] = useDevicePref(homepagePref);
  const [choosing, setChoosing] = useState(false);
  const list = useEveryOpenNoteList();
  const listed = useListed();
  const rowId = useId();
  const entry = homepage ? list.find((each) => each.id === homepage) : undefined;
  const missing = homepage !== null && listed(homepage) === false;
  // Launch's choices are the Homepage plugin's (PEN-389): without it, the last session.
  const shown = useFeatureOn('homepage');
  if (!shown) return null;
  return (
    <>
      <GroupHead id={`${id}-launch`} scope>
        Launch
      </GroupHead>
      <div className="settings-group" role="group" aria-labelledby={`${id}-launch`}>
        <SettingRow
          setting="on-launch"
          label="On Launch"
          labelId={`${rowId}-l`}
          help="What Penmoss opens when it starts. Today’s Note, the Homepage and New Note open in front of your tabs from last time."
          testId="on-launch-setting"
        >
          <Segmented
            name={`${rowId}-choice`}
            labelledBy={`${rowId}-l`}
            value={choice}
            options={ON_LAUNCH_CHOICES.map(({ value, label }) => ({ value, label }))}
            event="settings.note.on-launch"
            testId="on-launch"
            onChange={setChoice}
          />
        </SettingRow>
        <SettingRow
          setting="homepage"
          label="Homepage"
          labelId={`${rowId}-h`}
          help={
            missing
              ? 'Not found: it is in Trash or in a notebook that isn’t open. Last Session opens instead.'
              : 'Any note, base or page. Also Set as Homepage in its ⋯ menu.'
          }
          testId="homepage-setting"
          extra={
            <span className="settings-row-note" data-testid="homepage-title">
              {homepage === null ? 'None' : entry ? displayTitle(entry.title) : 'Not Found'}
            </span>
          }
        >
          <button
            type="button"
            className="btn"
            data-ui="menu"
            data-event="settings.note.homepage-choose"
            data-testid="homepage-choose"
            onClick={() => setChoosing(true)}
          >
            Choose…
          </button>
          <button
            type="button"
            className="btn quiet"
            data-ui="item"
            data-event="settings.note.homepage-clear"
            data-testid="homepage-clear"
            disabled={homepage === null}
            onClick={() => setHomepage(null)}
          >
            Clear
          </button>
        </SettingRow>
      </div>
      {choosing ? (
        <Palette
          mode="homepage"
          notes={recentNotes(list, openedNotes.read(), null, list.length)}
          onRunCommand={() => setChoosing(false)}
          onOpenNote={(note) => {
            setHomepage(note);
            setChoosing(false);
          }}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </>
  );
}
