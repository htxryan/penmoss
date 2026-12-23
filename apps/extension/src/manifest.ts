/**
 * One Manifest V3 source for both Chrome/Chromium and Firefox builds (PEN-254, A1900).
 *
 * Chrome/Chromium uses `side_panel`, a module service worker and a pinned `key`.
 * Firefox uses `sidebar_action`, a module background script and `browser_specific_settings.gecko`.
 */
import { extensionContentSecurityPolicy } from '@penmoss/host-api/csp';
import { CHROME_EXTENSION_PUBLIC_KEY, FIREFOX_EXTENSION_ID } from './extension-id.ts';

export type BrowserTarget = 'chrome' | 'firefox';

export const EXTENSION_PAGES = ['panel', 'popup', 'options', 'newtab', 'note'] as const;

export interface ManifestOptions {
  readonly version: string;
  /** Pin `key` in the Chrome manifest (default true; CWS upload builds may omit it if re-signed). */
  readonly includeKey?: boolean;
}

const ICONS: Readonly<Record<string, string>> = {
  '16': 'icons/icon-16.png',
  '32': 'icons/icon-32.png',
  '48': 'icons/icon-48.png',
  '128': 'icons/icon-128.png',
};

/** Generates a strict Manifest V3 object for `target` (`chrome` or `firefox`). */
export function buildManifest(
  target: BrowserTarget,
  options: ManifestOptions,
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    manifest_version: 3,
    name: 'Penmoss',
    version: options.version,
    description:
      'Web clippings and Today, This Week, or a designated Penmoss note in your browser side panel.',
    icons: ICONS,
    action: {
      default_title: 'Penmoss',
      default_popup: 'popup.html',
      default_icon: ICONS,
    },
    options_ui: {
      page: 'options.html',
      open_in_tab: true,
    },
    chrome_url_overrides: {
      newtab: 'newtab.html',
    },
    // Away from a Mac, Chrome keeps Alt+Shift+N (split view) and Alt+Shift+P (a tab group).
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+Q', mac: 'Alt+Shift+N' },
        description: 'Open Quick Capture',
      },
      'open-panel': {
        suggested_key: { default: 'Alt+Shift+K', mac: 'Alt+Shift+P' },
        description: 'Open Penmoss Side Panel',
      },
      'clip-page': {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Clip This Page',
      },
    },
    content_security_policy: {
      extension_pages: extensionContentSecurityPolicy(),
    },
  };

  if (target === 'chrome') {
    return {
      ...base,
      ...(options.includeKey !== false ? { key: CHROME_EXTENSION_PUBLIC_KEY } : {}),
      permissions: [
        'storage',
        'identity',
        'nativeMessaging',
        'sidePanel',
        'activeTab',
        'scripting',
        'contextMenus',
      ],
      optional_permissions: ['debugger'],
      side_panel: {
        default_path: 'panel.html',
      },
      background: {
        service_worker: 'background.js',
        type: 'module',
      },
    };
  }

  return {
    ...base,
    permissions: [
      'storage',
      'identity',
      'nativeMessaging',
      'activeTab',
      'scripting',
      'contextMenus',
    ],
    sidebar_action: {
      default_panel: 'panel.html',
      default_title: 'Penmoss',
      default_icon: ICONS,
    },
    background: {
      scripts: ['background.js'],
      type: 'module',
    },
    browser_specific_settings: {
      gecko: {
        id: FIREFOX_EXTENSION_ID,
        strict_min_version: '128.0',
      },
    },
  };
}
