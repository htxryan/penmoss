/**
 * A page's Open In and Launch Claude Code, in its ⋯ menu on the Mac (PEN-334, PEN-333). Open In
 * opens the page's folder (kept in step with the page, `page-folder.ts`) in Finder, VS Code when
 * it is installed, or TextEdit; Launch Claude Code opens a terminal there running `claude`, told
 * what the folder is and given Pages' guide for agents.
 */
import type { KindManifest, RegisteredPlugin } from '@penmoss/plugins';
import type * as Y from '@y/y';
import { useEffect, useState } from 'react';
import { desktop, type PageFolderApp, type PageFolderApps } from '../desktop/bridge';
import { MenuItem, SubMenu } from '../shell/Menu';
import type { GitSource } from '../sources/git-source';
import { showToast } from '../toasts/toasts';
import { pluginFiles } from './frame/bundle';
import { openPageFolder, pageEntry } from './page-folder';

/** What the terminal's Claude Code is told about the folder, then the kind's guide. */
export function claudeContext(title: string, guide: string | null): string {
  return [
    `This folder holds the files of “${title}”, a Penmoss page: a small web app kept in a notebook.`,
    'Penmoss keeps the folder and the page in step: each file you save here goes into the page, which shows it at once, and a change made in Penmoss comes back here.',
    'Files whose names start with a dot stay in this folder only.',
    guide ? `\n${guide}` : '',
  ].join('\n');
}

async function kindGuide(
  source: GitSource,
  plugin: RegisteredPlugin,
  kind: KindManifest,
): Promise<string | null> {
  if (!kind.agentGuide) return null;
  try {
    const files = await pluginFiles(source, plugin);
    if ('assets' in files) {
      const answer = await fetch(new URL(kind.agentGuide, files.assets));
      return answer.ok ? await answer.text() : null;
    }
    const bytes = files.files.get(kind.agentGuide);
    return bytes ? new TextDecoder().decode(bytes) : null;
  } catch {
    return null;
  }
}

const failed = (what: string) =>
  showToast({ text: `Couldn’t ${what}.`, tone: 'error', testId: 'page-folder-failed' });

export function PageFolderMenu({
  source,
  id,
  title,
  doc,
  plugin,
  kind,
}: {
  readonly source: GitSource;
  readonly id: string;
  readonly title: string;
  readonly doc: Y.Doc;
  readonly plugin: RegisteredPlugin;
  readonly kind: KindManifest;
}) {
  const host = desktop()?.pageFolder;
  const [apps, setApps] = useState<PageFolderApps | null>(null);
  useEffect(() => {
    let live = true;
    void host?.apps().then((found) => {
      if (live) setApps(found);
    });
    return () => {
      live = false;
    };
  }, [host]);
  if (!host) return null;
  const key = `${source.id}/${id}`;
  const openIn = async (using: PageFolderApp) => {
    if (!(await openPageFolder(source, id, title))) failed('make the page’s folder');
    else if (!(await host.openIn(key, using, pageEntry(doc)))) failed('open the page’s folder');
  };
  const launch = async (terminal: string) => {
    if (!(await openPageFolder(source, id, title))) {
      failed('make the page’s folder');
      return;
    }
    const context = claudeContext(title, await kindGuide(source, plugin, kind));
    if (!(await host.launch(key, terminal, context))) failed('open the terminal');
  };
  return (
    <>
      <SubMenu icon="folder" label="Open In" data-testid="page-open-in" data-event="page.open-in">
        <MenuItem
          icon="folder"
          data-event="page.open-in.finder"
          data-testid="page-open-in-finder"
          onClick={() => void openIn('finder')}
        >
          Finder
        </MenuItem>
        {apps?.vscode ? (
          <MenuItem
            icon="code"
            data-event="page.open-in.vscode"
            data-testid="page-open-in-vscode"
            onClick={() => void openIn('vscode')}
          >
            VS Code
          </MenuItem>
        ) : null}
        <MenuItem
          icon="file"
          data-event="page.open-in.textedit"
          data-testid="page-open-in-textedit"
          onClick={() => void openIn('textedit')}
        >
          TextEdit
        </MenuItem>
      </SubMenu>
      {apps && apps.terminals.length > 0 ? (
        <SubMenu
          icon="terminal"
          label="Launch Claude Code"
          data-testid="page-launch-claude"
          data-event="page.launch-claude"
        >
          {apps.terminals.map((terminal) => (
            <MenuItem
              key={terminal.id}
              icon="terminal"
              data-event="page.launch-claude.terminal"
              data-testid={`page-launch-claude-${terminal.id}`}
              onClick={() => void launch(terminal.id)}
            >
              {terminal.name}
            </MenuItem>
          ))}
        </SubMenu>
      ) : null}
    </>
  );
}
