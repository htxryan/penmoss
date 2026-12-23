/**
 * Git for the app in a browser (PEN-198): the relay runs each transport call a browser's engine
 * makes, as the Mac's main process runs them on system git (A853). The page names the call and
 * its arguments (`OpTransport`, over `encodeWire`); the relay checks them (`runTransportOp`) and
 * runs them on GitHub's API with the notebook's App installation token or its own token. No
 * token, and no note, is kept for the browser: the relay is a pipe that holds the keys.
 *
 * Each served notebook has one transport here for browsers, apart from claude.ai's copy, so the
 * browser's commits are by the owner, never by the agent. Its blob cache lasts as long as the
 * Durable Object does.
 */
import { refusal } from './answers';
import {
  ARCHIVE_OP,
  GitTransportError,
  commitId,
  decodeWire,
  encodeWire,
  isTransportOp,
  opRefusal,
  runTransportOp,
  type OpAnswer,
} from '@penmoss/git-notebook';
import { GitHubTransport } from '@penmoss/git-notebook/github';
import { placeKey } from './config';
import type { AppTokens } from './github-auth';
import type { StoredNotebook } from './notebook-list';

export interface BrowserGitOptions {
  readonly api: string;
  /** The served notebooks, as the list holds them now. */
  readonly notebooks: () => readonly StoredNotebook[];
  readonly app: () => AppTokens | null;
  /** Who the browser's commits are by: the owner. */
  readonly author: () => Promise<{ readonly name: string; readonly email: string }>;
  readonly fetch: typeof fetch;
  readonly clock?: () => number;
}

/**
 * What one call answered: the HTTP status, and the body (`encodeWire` of an `OpAnswer`), or a
 * commit's tarball (`ARCHIVE_OP`) as GitHub sends it: far past what the relay may hold at once.
 */
export type BrowserGitAnswer =
  | { readonly status: number; readonly body: Uint8Array<ArrayBuffer> }
  | { readonly status: 200; readonly archive: ReadableStream<Uint8Array> };

/** A call's body is at most this big (a commit's files); GitHub takes no more in a blob anyway. */
export const MAX_CALL_BYTES = 100 * 1024 * 1024;

const answer = (status: number, value: OpAnswer): BrowserGitAnswer => ({
  status,
  body: encodeWire(value),
});

export class BrowserGit {
  private readonly transports = new Map<
    string,
    { notebook: StoredNotebook; git: GitHubTransport }
  >();

  constructor(private readonly options: BrowserGitOptions) {}

  /** The transport for the notebook at `key`, or null when the relay doesn't serve it. */
  private transport(key: string): GitHubTransport | null {
    const notebook = this.options.notebooks().find((each) => placeKey(each) === key);
    if (!notebook) {
      this.transports.delete(key);
      return null;
    }
    const held = this.transports.get(key);
    // A notebook's token replaced since: a new transport, with the new token.
    if (held && held.notebook.token === notebook.token) return held.git;
    const token = notebook.token;
    const git = new GitHubTransport({
      repository: notebook.repository,
      branch: notebook.branch,
      root: notebook.root,
      token: token
        ? () => Promise.resolve(token)
        : () => {
            const app = this.options.app();
            if (!app) {
              throw new GitTransportError('auth', 'Set up the relay’s GitHub App first.');
            }
            return app.token(notebook.repository);
          },
      author: () => this.options.author(),
      api: this.options.api,
      fetch: this.options.fetch,
      ...(this.options.clock ? { clock: this.options.clock } : {}),
    });
    this.transports.set(key, { notebook, git });
    return git;
  }

  /** One call, as the page sent it: `{ op, args }` over the wire. */
  async call(key: string, body: Uint8Array): Promise<BrowserGitAnswer> {
    let request: { op?: unknown; args?: unknown };
    try {
      request = decodeWire(body) as { op?: unknown; args?: unknown };
    } catch (error) {
      return answer(400, { ok: false, error: opRefusal(error) });
    }
    const { op, args } = request ?? {};
    if ((op !== ARCHIVE_OP && !isTransportOp(op)) || !Array.isArray(args)) {
      return answer(400, refusal('invalid_request', 'Unknown git call.'));
    }
    const git = this.transport(key);
    if (!git) {
      return answer(404, refusal('not_found', 'This relay doesn’t serve that notebook.'));
    }
    try {
      if (op === ARCHIVE_OP) return { status: 200, archive: await git.archive(commitId(args[0])) };
      return answer(200, { ok: true, value: await runTransportOp(git, op, args) });
    } catch (error) {
      return answer(200, { ok: false, error: opRefusal(error) });
    }
  }
}
