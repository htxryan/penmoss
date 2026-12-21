/**
 * Shared interface for extension background worker backends (Mac native, Relay, Fake) and wire
 * error helpers (PEN-407 / T5).
 */
import { toBase64 as bytesToBase64 } from '@penmoss/core/base64';
import { encodeWire, type WriterRecord } from '@penmoss/git-notebook';
import type { GitAnswer, GitNotebookInfo } from '@penmoss/host-api';
import type {
  ExtensionClipPageResponse,
  ExtensionClipPictureResponse,
} from '@penmoss/host-api/extension-messages';

export interface BackgroundBackend {
  listNotebooks(): Promise<readonly GitNotebookInfo[]>;
  gitOp(localId: string, wire: string): Promise<{ readonly wire: string }>;
  writerSecret(localId: string, value?: string): Promise<GitAnswer<string | null>>;
  resumeWriter(localId: string): Promise<WriterRecord | null>;
  keepWriter(localId: string, record: WriterRecord): Promise<{ readonly ok: boolean }>;
  clipPicture(url: string): Promise<ExtensionClipPictureResponse>;
  clipLinkedPage?(url: string): Promise<ExtensionClipPageResponse>;
  open?(target: string): Promise<{ readonly opened: boolean }>;
  analytics?(call: Record<string, unknown>): Promise<unknown>;
}

/** Encodes a structured git transport error onto the base64 wire format expected by extension pages. */
export function wireError(code: string, message: string): { readonly wire: string } {
  return {
    wire: bytesToBase64(encodeWire({ ok: false, error: { code, message } })),
  };
}
