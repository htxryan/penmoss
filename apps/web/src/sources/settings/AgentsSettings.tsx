/**
 * Settings → Agents (A1098; One Page, Folded in PEN-146, amending A1125), in the Mac app: how
 * agents such as Claude Code and Codex reach the git notebooks on this Mac. A page of its own,
 * not a notebook's, since the MCP server is to work across notebooks.
 *
 * - **The penmoss command** (A992): one line when it is installed and on PATH ("penmoss command
 *   installed", its path, Manage…); the full card otherwise, or once Manage… opens it.
 * - **The MCP Server** (PEN-155): the one `penmoss mcp` for every notebook, with Claude Code's
 *   and Codex's lines. No agent is named by hand (A1586).
 * - **Agent Copies on This Mac** (A993, D52): each notebook a row that folds open in place, with
 *   its agent copies: the one Penmoss makes, which the server uses, and older copies connected by
 *   name, with Remove. `/settings/agents/<notebook id>` opens with that notebook unfolded.
 * - What agents changed, in every notebook, is the page beside this one: Agent Activity.
 */
import { Icon } from '@penmoss/ui/icons';
import { useEffect, useId, useState } from 'react';
import { desktop, type DesktopAgents, type LocalAgentInfo } from '@penmoss/host-api';
import { linkHandler, notebookAgentsPath, settingsPath } from '../../router';
import { GroupHead, SettingsHeader } from '../../settings/kit';
import { AgentServer, CommandLine, GitLocalAgents } from './LocalAgents';
import { type GitSource, useAllSources, useGitInfo } from '..';
import '../sources.css';
import './notebook-settings.css';
import { counted } from '@penmoss/core/words';
import { addressOf } from '../../address';

const ACTIVITY_PATH = settingsPath('agent-activity');

export function AgentsSettings({ item }: { item?: string | undefined }) {
  const bridge = desktop();
  const agents = bridge?.agents;
  const cli = bridge?.cli;
  const state = useAllSources();
  const id = useId();
  /** The notebooks unfolded: the one the address names, then whichever the person opens. */
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(item ? [item] : []));
  // Another notebook's address while the page is open (a link, Back): it unfolds too.
  const [named, setNamed] = useState(item);
  if (named !== item) {
    setNamed(item);
    if (item && !open.has(item)) setOpen(new Set([...open, item]));
  }
  if (!agents || !cli) return null;
  const sources = state.all;
  const missing = item !== undefined && !sources.some((each) => each.id === item);
  const fold = (sourceId: string, unfolded: boolean) =>
    setOpen((was) => {
      const next = new Set(was);
      if (unfolded) next.add(sourceId);
      else next.delete(sourceId);
      return next;
    });
  return (
    <section
      className="settings-section nset-page"
      aria-labelledby={`${id}-h`}
      data-testid="agents-settings"
    >
      <SettingsHeader id={`${id}-h`} title="Agents" />
      <CommandLine cli={cli} />
      <AgentServer cli={cli} />
      <GroupHead scope>Agent Copies on This Mac</GroupHead>
      {missing ? (
        <p className="muted" data-testid="agents-notebook-missing">
          That notebook isn’t on this Mac.
        </p>
      ) : null}
      {sources.length === 0 ? (
        <p className="muted">
          No notebooks on this Mac yet:{' '}
          <a
            href={settingsPath('git-notebooks')}
            data-command="app.gitNotebooks"
            onClick={linkHandler(settingsPath('git-notebooks'))}
          >
            add one
          </a>
          .
        </p>
      ) : (
        <ul
          className="nset-fold-list"
          data-testid="agents-notebook-list"
          data-setting="agent-copies-on-this-mac"
        >
          {sources.map((source) => (
            <NotebookAgentsRow
              key={source.id}
              source={source}
              agents={agents}
              open={open.has(source.id)}
              onFold={(unfolded) => fold(source.id, unfolded)}
            />
          ))}
        </ul>
      )}
      <p className="muted nset-pointer">
        What agents changed, in every notebook, is on{' '}
        <a
          data-event="settings.agents.activity-link"
          href={addressOf(ACTIVITY_PATH)}
          data-ui="item"
          data-testid="agents-activity-link"
          onClick={linkHandler(ACTIVITY_PATH)}
        >
          Agent Activity
        </a>
        .
      </p>
    </section>
  );
}

/** How many agent copies a notebook has, once main has said (null until then). */
function useAgentCount(
  agents: DesktopAgents,
  localId: string,
): readonly [number | null, (n: number) => void] {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    void agents.list(localId).then(
      (result) => {
        if (!cancelled) setCount(result?.ok ? result.value.length : 0);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [agents, localId]);
  return [count, setCount];
}

const countWords = (agents: readonly LocalAgentInfo[] | null, count: number | null) => {
  if (agents && agents.length > 0) return agents.map((agent) => agent.label).join(', ');
  if (count === null) return '';
  return count === 0 ? 'No Agent Copies' : counted(count, 'Agent Copy', 'Agent Copies');
};

/** A notebook's row: its name and its agent copies' names, folding open in place to them. */
function NotebookAgentsRow({
  source,
  agents: agentsBridge,
  open,
  onFold,
}: {
  source: GitSource;
  agents: DesktopAgents;
  open: boolean;
  onFold: (unfolded: boolean) => void;
}) {
  const info = useGitInfo(source);
  const [count, setCount] = useAgentCount(agentsBridge, info.localId);
  const [agents, setAgents] = useState<readonly LocalAgentInfo[] | null>(null);
  const id = useId();
  return (
    <li
      data-testid="agents-notebook-row"
      data-notebook-id={source.id}
      data-path={notebookAgentsPath(source.id)}
      data-open={open ? 'true' : undefined}
    >
      <div className="nset-fold-head">
        <button
          data-event={
            open ? 'settings.agents.notebook.collapse' : 'settings.agents.notebook.expand'
          }
          type="button"
          className="nset-fold-toggle"
          data-ui="item"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          data-testid="agents-notebook-fold"
          onClick={() => onFold(!open)}
        >
          <Icon name={open ? 'chevD' : 'chevR'} size={14} />
          <span className="nset-fold-text">
            <span className="nset-fold-name">{info.name}</span>
            <span className="nset-fold-count" data-testid="agents-notebook-count">
              {countWords(agents, count)}
            </span>
          </span>
        </button>
      </div>
      {open ? (
        <div
          id={`${id}-body`}
          className="nset-fold-body notebook-agents"
          data-testid="notebook-agents"
          data-notebook-id={source.id}
        >
          <GitLocalAgents
            agents={agentsBridge}
            localId={info.localId}
            onAgents={(list) => {
              setAgents(list);
              setCount(list.length);
            }}
          />
        </div>
      ) : null}
    </li>
  );
}
