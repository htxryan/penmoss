/**
 * Gate for extension surfaces that edit notes (`panel.html`, `popup.html`, `note.html`,
 * `newtab.html`, PEN-257 T4): renders a compact "Not Connected / Open Options…" screen when no
 * notebooks are connected yet, and mounts `JournalScope` + `ThemeProvider` once at least one
 * notebook is open.
 */
import type { ReactNode } from 'react';
import { CommandsProvider } from '../commands';
import { TooltipLayer } from '../shell';
import { isOpen, JournalScope, useAllSources } from '../sources';
import { ThemeContext, type ThemeController, ThemeProvider } from '../theme';
import { ToastStack } from '../toasts';
import { openExtensionPage } from './prefs';
import { ExtensionEmpty } from './ExtensionEmpty';
import './extension-panel.css';

export function ExtensionGate({
  theme,
  children,
}: {
  readonly theme: ThemeController;
  readonly children: ReactNode;
}) {
  const state = useAllSources();
  if (!isOpen(state)) {
    return (
      <ThemeContext.Provider value={theme}>
        <main className="ext-panel" data-testid="extension-disconnected">
          <ExtensionEmpty
            icon="link"
            title="Not Connected"
            action={
              <button
                type="button"
                className="btn primary"
                data-ui="item"
                data-event="extension.panel.options"
                data-testid="extension-open-options"
                onClick={() => openExtensionPage('options.html')}
              >
                Open Options…
              </button>
            }
          >
            Connect Penmoss on your Mac or sign in to your relay in Options to use your notes here.
          </ExtensionEmpty>
        </main>
      </ThemeContext.Provider>
    );
  }
  return (
    <JournalScope>
      <ThemeProvider controller={theme}>
        <CommandsProvider>
          {children}
          <ToastStack />
          <TooltipLayer />
        </CommandsProvider>
      </ThemeProvider>
    </JournalScope>
  );
}
