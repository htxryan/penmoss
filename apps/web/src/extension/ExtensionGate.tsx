/**
 * Gate for extension surfaces that edit notes (`panel.html`, `popup.html`, `note.html`,
 * `newtab.html`, PEN-257 T4): renders a compact "Not Connected / Open Options…" screen when no
 * notebooks are connected yet, and mounts `JournalScope` + `ThemeProvider` once at least one
 * notebook is open.
 */
import type { ReactNode } from 'react';
import { CommandsProvider } from '../commands/CommandsRoot';
import { TooltipLayer } from '../shell/Tooltip';
import { JournalScope } from '../sources/JournalScope';
import { useAllSources } from '../sources/hooks';
import { isOpen } from '../sources/registry';
import type { ThemeController } from '../theme/controller';
import { ThemeContext } from '../theme/hooks';
import { ThemeProvider } from '../theme/ThemeProvider';
import { ToastStack } from '../toasts/ToastStack';
import { openExtensionPage } from './prefs';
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
          <div className="ext-empty">
            <h1>Not Connected</h1>
            <p>
              Connect Penmoss on your Mac or sign in to your relay in Options to use your notes
              here.
            </p>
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
          </div>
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
