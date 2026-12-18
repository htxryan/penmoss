/** Settings → Note → Links → Preview Links on Hover (PEN-369): on this device, every window. */
import { isApplePlatform } from '@penmoss/editor/keys';
import { useId } from 'react';
import { GroupHead, SettingRow, Switch } from '../../pages/settings-rows';
import { useDevicePref } from '../../shell/device-pref';
import { linkPreviewPref } from './preference';

export function LinkPreviewSettings({ id }: { readonly id: string }) {
  const [on, setOn] = useDevicePref(linkPreviewPref);
  const rowId = useId();
  return (
    <>
      <GroupHead id={`${id}-links`} scope>
        Links
      </GroupHead>
      <div className="settings-group" role="group" aria-labelledby={`${id}-links`}>
        <SettingRow
          setting="preview-links-on-hover"
          label="Preview Links on Hover"
          labelFor={rowId}
          help={<span>{LINK_PREVIEW_HELP}</span>}
          helpId={`${rowId}-help`}
          testId="link-preview-setting"
        >
          <Switch
            id={rowId}
            checked={on}
            aria-describedby={`${rowId}-help`}
            data-event="settings.note.link-preview"
            data-testid="link-preview-switch"
            onChange={(event) => setOn(event.target.checked)}
          />
        </SettingRow>
      </div>
    </>
  );
}

const LINK_PREVIEW_HELP = `Rest on a link to see its note; hold ${isApplePlatform() ? '⌘' : 'Ctrl'} to see it at once.`;
