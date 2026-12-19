/**
 * The Worker's bindings, and the Durable Objects it reaches through them: the relay's one store
 * (the notebooks and the relay's settings) and each kept browser's usage record.
 */
import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import type { AppSummary, StoredApp } from './app';
import type { AnalyticsCall, BrowserContext } from './browser-analytics';
import type { BrowserGitAnswer } from './browser-git';
import type { Borrower, WriterAnswer, WriterCall } from './browser-writers';
import type { RelaySettings } from './config';
import type { OwnerToken } from './github-auth';
import type { NotebooksStore } from './notebooks';

/** What the Worker asks of the relay's Durable Object. */
export interface RelayStore extends NotebooksStore {
  keepOwnerToken(token: OwnerToken): Promise<void>;
  summary(): Promise<AppSummary | null>;
  /** The App's client id and secret, for a sign-in; null before setup. */
  signIn(): Promise<{ readonly clientId: string; readonly clientSecret: string } | null>;
  keepApp(app: StoredApp): Promise<'kept' | 'exists'>;
  /** One git call from the app in a browser (PEN-198). */
  gitCall(key: string, body: Uint8Array): Promise<BrowserGitAnswer>;
  /** A writer call from the app in a browser (PEN-199). */
  writerCall(key: string, who: Borrower, call: WriterCall): Promise<WriterAnswer>;
  /** A browser signed out (PEN-199): its session's writers go back, a kept browser's go. */
  signedOut(session: string, browser: string | null): Promise<void>;
}

export interface LoginEnv extends RelaySettings {
  readonly OAUTH_KV: KVNamespace;
  readonly OAUTH_PROVIDER: OAuthHelpers;
  readonly NOTEBOOK: DurableObjectNamespace;
  /** The app's files (PEN-200, A1710): Workers static assets, absent in a relay built without. */
  readonly ASSETS?: Fetcher;
  /** Cloudflare Browser Rendering, when the relay has it: a web clip's screenshot (PEN-213). */
  readonly BROWSER?: BrowserRun;
  /** The browser app's end-to-end suite only: clips may reach this computer (A1765). */
  readonly PENMOSS_TEST_CLIP_LOCAL?: string;
  /** Optional Apple Team ID for Universal Links AASA (PEN-353). */
  readonly APPLE_TEAM_ID?: string;
  /** Optional comma-separated SHA-256 cert fingerprints for Android App Links (PEN-353). */
  readonly ANDROID_CERT_SHA256?: string;
}

/** The one Durable Object: the notebooks, and the relay's settings. */
export const storeOf = (env: LoginEnv) =>
  env.NOTEBOOK.get(env.NOTEBOOK.idFromName('notebook')) as unknown as RelayStore;

/** A kept browser's usage record (PEN-203, A1713): an object of its own. */
export interface BrowserRecord {
  analyticsCall(call: AnalyticsCall, context: BrowserContext): Promise<unknown>;
  forgetAnalytics(): Promise<void>;
}

export const recordOf = (env: LoginEnv, browser: string) =>
  env.NOTEBOOK.get(env.NOTEBOOK.idFromName(`analytics:${browser}`)) as unknown as BrowserRecord;
