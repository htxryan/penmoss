/**
 * Send Feedback issue filing and deduplication ledger on the Mac (T57, A1010–A1011, PEN-406):
 * separated from `GitHubToken` so token sealing/account management and feedback submission live
 * in distinct services.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GITHUB_API } from '@penmoss/core/github-rest';
import {
  FEEDBACK_REPO,
  FeedbackGitHub,
  fileFeedback,
  GITHUB_UPLOADS,
  TOKEN_MESSAGES,
  type FeedbackAnswer,
  type FeedbackLedger,
  type FeedbackLedgerEntry,
} from '@penmoss/core/feedback-github';
import { writeFileAtomic } from './atomic-file';
import { bestEffort } from '@penmoss/core/best-effort';

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** How many filed or tried submissions the ledger keeps (the outbox holds far fewer). */
const LEDGER_MAX = 200;

export interface FeedbackFilerOptions {
  readonly dir: string;
  /** Returns the primary GitHub token for Send Feedback, or null when none is saved. */
  readonly token: () => Promise<string | null>;
  /** Records or clears what GitHub said when filing with the primary token. */
  readonly noteProblem: (problem: string | null) => Promise<void>;
  readonly fetch: Fetch;
  /** A local fake GitHub for the Playwright suite (unpackaged builds only, config.ts). */
  readonly api?: string | null;
  readonly log?: (message: string) => void;
  readonly now?: () => number;
}

export class FeedbackFiler {
  private ledgerLoaded: Map<string, FeedbackLedgerEntry> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly options: FeedbackFilerOptions) {}

  private get ledgerFile(): string {
    return join(this.options.dir, 'feedback-ledger.json');
  }

  private github(token: string): FeedbackGitHub {
    const base = this.options.api ?? null;
    return new FeedbackGitHub(
      {
        api: base ?? GITHUB_API,
        uploads: base ?? GITHUB_UPLOADS,
        owner: FEEDBACK_REPO.owner,
        repo: FEEDBACK_REPO.repo,
        repoId: FEEDBACK_REPO.repoId,
        token,
      },
      this.options.fetch,
    );
  }

  private async ledgerRows(): Promise<Map<string, FeedbackLedgerEntry>> {
    if (this.ledgerLoaded) return this.ledgerLoaded;
    const rows = new Map<string, FeedbackLedgerEntry>();
    await bestEffort(async () => {
      const parsed = JSON.parse(await readFile(this.ledgerFile, 'utf8')) as Record<
        string,
        FeedbackLedgerEntry
      >;
      for (const [id, entry] of Object.entries(parsed)) {
        if (entry && typeof entry.createdAt === 'number') rows.set(id, entry);
      }
    });
    this.ledgerLoaded = rows;
    return rows;
  }

  private readonly ledger: FeedbackLedger = {
    get: async (id) => (await this.ledgerRows()).get(id) ?? null,
    set: async (id, entry) => {
      const rows = await this.ledgerRows();
      rows.delete(id);
      rows.set(id, entry);
      while (rows.size > LEDGER_MAX) rows.delete(rows.keys().next().value!);
      const snapshot = Object.fromEntries(rows);
      this.writing = this.writing
        .then(async () => {
          await mkdir(this.options.dir, { recursive: true });
          await writeFileAtomic(this.ledgerFile, JSON.stringify(snapshot));
        })
        .catch((error: unknown) =>
          this.options.log?.(`feedback ledger not saved: ${String(error)}`),
        );
      await this.writing;
    },
  };

  /**
   * Files one submission (A1010): the page's `payload` part and its screenshots. Answers the
   * Worker's shape; with no token, status 0 `no_github_token`, which the outbox keeps waiting.
   */
  async file(
    payload: unknown,
    screenshots: ReadonlyArray<{ readonly type: string; readonly bytes: Uint8Array }>,
  ): Promise<FeedbackAnswer> {
    const token = await this.options.token();
    if (!token) {
      return {
        status: 0,
        body: { error: { code: 'no_github_token', message: TOKEN_MESSAGES.missing } },
      };
    }
    const answer = await fileFeedback({
      github: this.github(token),
      ledger: this.ledger,
      payload: typeof payload === 'string' ? payload : '',
      screenshots: screenshots.map((shot) => ({
        type: shot.type,
        blob: new Blob([shot.bytes as Uint8Array<ArrayBuffer>], { type: shot.type }),
      })),
      client: 'mac',
      ...(this.options.now ? { now: this.options.now } : {}),
    });
    const refused =
      'error' in answer.body && answer.body.error.code === 'token_cannot_file'
        ? answer.body.error.message
        : null;
    if (refused || answer.status < 300) await this.options.noteProblem(refused);
    return answer;
  }
}
