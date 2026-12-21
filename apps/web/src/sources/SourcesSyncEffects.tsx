/**
 * Cross-notebook sync links (A1137 settings-in-step, PEN-338 same-plugins): kept in their own
 * component mounted once at app root rather than inside `CommandOverlays` (T6 of PEN-401).
 */
import { useSamePlugins } from '../plugins';
import { useSourcesState } from './hooks';
import { useSettingsInStep } from './settings-in-step';

export function SourcesSyncEffects() {
  const sourcesState = useSourcesState();
  useSettingsInStep(sourcesState);
  useSamePlugins(sourcesState);
  return null;
}
