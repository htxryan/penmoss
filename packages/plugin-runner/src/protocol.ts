/**
 * The plugin message API, version 1 (PEN-296 T3, P1): what a runner frame and the host say to
 * each other. A frame says hello to the app's window with its token; the host answers with a
 * MessagePort and the frame's files; from then on every call and event goes over that port.
 */
import type { FrameKind } from './grant';

export const API_VERSION = 1;

/** Frame → the app's window, before it has a port. */
export interface Hello {
  readonly penmoss: 'hello';
  readonly api: number;
  readonly token: string;
}

/** The app's tokens as CSS variables, and whether it is dark. */
export interface FrameTheme {
  readonly dark: boolean;
  readonly vars: Readonly<Record<string, string>>;
}

/** Host → frame, with the port: what to show. */
export interface Start {
  readonly penmoss: 'start';
  readonly api: number;
  readonly kind: FrameKind;
  /** The file to open first (`index.html`, a plugin's `viewer.html`). */
  readonly entry: string;
  /** The frame's files by path: a plugin's bundle, or a page's own files. */
  readonly files: readonly (readonly [string, Uint8Array])[];
  /**
   * A shipped plugin's folder on the app's own origin (P11): its files load from there by URL,
   * so a big one (Excalidraw's fonts) loads only what it uses. `files` is then empty.
   */
  readonly assets?: string;
  readonly theme: FrameTheme;
  /** What it was opened for: the item and the plugin, when there are. */
  readonly context: FrameContext;
  /** Where a page opens scrolled to: where its last frame was (PEN-297). */
  readonly scroll?: { readonly x: number; readonly y: number };
  /** An in-page #anchor to scroll to once loaded (PEN-351, PEN-353). */
  readonly fragment?: string;
  /** Offline Artifact Runtime folder URL (`.../plugins/pages/runtime/`) for React/JSX/Tailwind pages (PEN-342 T3). */
  readonly runtime?: string;
  /** Whether Tailwind browser JIT is injected (default true for .jsx/.tsx entries). */
  readonly tailwind?: boolean;
}

interface FrameContext {
  readonly item?: { readonly id: string; readonly kind: string; readonly title: string };
  readonly plugin?: { readonly id: string; readonly name: string };
}

/** Frame → host over the port. */
export interface Call {
  readonly id: number;
  readonly method: string;
  readonly params?: unknown;
}

/** Host → frame over the port: a call's answer. */
export type Answer =
  | { readonly id: number; readonly result: unknown }
  | { readonly id: number; readonly error: { readonly code: string; readonly message: string } };

/** Host → frame over the port: something happened (the item changed, the theme changed). */
export interface Event {
  readonly event: string;
  readonly data?: unknown;
}

/** Why a call was refused, as `error.code`. */
export type ErrorCode =
  | 'not_allowed' // the frame wasn't granted it: the message names the permission
  | 'not_found'
  | 'bad_request'
  | 'unknown_method'
  | 'failed';

export function isHello(value: unknown): value is Hello {
  const v = value as Partial<Hello> | null;
  return !!v && v.penmoss === 'hello' && typeof v.api === 'number' && typeof v.token === 'string';
}

export function isStart(value: unknown): value is Start {
  const v = value as Partial<Start> | null;
  return (
    !!v &&
    v.penmoss === 'start' &&
    v.api === API_VERSION &&
    (v.kind === 'plugin' || v.kind === 'page') &&
    typeof v.entry === 'string' &&
    Array.isArray(v.files)
  );
}

export function isCall(value: unknown): value is Call {
  const v = value as Partial<Call> | null;
  return !!v && typeof v.id === 'number' && typeof v.method === 'string';
}
