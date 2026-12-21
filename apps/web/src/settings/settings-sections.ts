/**
 * Which Settings sections this build shows, and the commands that open them (PEN-146): one list,
 * `SETTINGS_PAGES`, so the nav, Search Settings and the commands agree on what is there. Git,
 * agents, updates, meaning, GitHub and privacy need the Mac app's bridges; a browser at a relay's
 * /app has This Browser and no agents or AI of its own (PEN-201, A1711).
 */
import { desktop, host } from '@penmoss/host-api';
import type { SettingsSection } from '../router';
import { SETTINGS_PAGES } from './settings-index';

/** Whether this build shows `id`. */
export function sectionAvailable(id: SettingsSection): boolean {
  const bridge = desktop();
  switch (id) {
    case 'git-notebooks':
    case 'agent-activity':
    case 'plugins':
      return Boolean(bridge?.git);
    case 'agents':
      return Boolean(bridge?.agents || bridge?.cli);
    case 'ai-descriptions':
      return host(bridge).capabilities.aiDescriptions;
    case 'this-browser':
      return host(bridge).capabilities.thisBrowserSettings;
    case 'browser-extension':
      return Boolean(bridge?.extensionHost);
    case 'updates':
      return Boolean(bridge?.updates);
    case 'meaning':
      return Boolean(bridge?.meaning);
    case 'github':
      return Boolean(bridge?.githubToken);
    case 'privacy':
      return Boolean(bridge?.analytics);
    default:
      return true;
  }
}

/** The sections this build shows, in the nav's order. */
export const availableSections = (): SettingsSection[] =>
  SETTINGS_PAGES.map((page) => page.id).filter(sectionAvailable);
