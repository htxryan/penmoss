import { GUIDED_NEW_BASE_SETTING, guidedNewBaseOf } from '@penmoss/core/settings';
import { useId } from 'react';
import { SettingRow, Switch } from '../pages/settings-rows';
import { useAppSettings } from '../sources/hooks';

/**
 * Guided New Base (PEN-274): whether New Base opens its steps (Notes, Properties, Layout, Name)
 * or makes a blank base at once. On unless turned off; synced, so it is the same on every Mac and
 * phone. A row of Settings → Note → Bases.
 */
export function GuidedNewBaseSetting() {
  const { workspace, settings, loaded } = useAppSettings();
  const id = useId();
  return (
    <SettingRow
      setting="guided-new-base"
      label="Guided New Base"
      labelFor={id}
      help={<span>{GUIDED_NEW_BASE_HELP}</span>}
      helpId={`${id}-help`}
      testId="guided-new-base-setting"
    >
      <Switch
        id={id}
        checked={guidedNewBaseOf(settings)}
        disabled={!loaded}
        aria-describedby={`${id}-help`}
        data-event="settings.guided-new-base"
        data-testid="guided-new-base"
        onChange={(event) => workspace.setSetting(GUIDED_NEW_BASE_SETTING, event.target.checked)}
      />
    </SettingRow>
  );
}

/** The row's help, as Android's says it too. */
const GUIDED_NEW_BASE_HELP =
  'New Base asks for its notes, properties and layout. Off, it makes a blank base.';
