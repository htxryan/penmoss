import { copyText, type NativeClipboardWriter } from '@penmoss/editor/copy';
import { desktop } from '@penmoss/host-api';

/** The Mac app shell's clipboard writer, or undefined on the web. */
export function nativeClipboard(): NativeClipboardWriter | undefined {
  const clipboard = desktop()?.clipboard;
  return clipboard ? (payload) => clipboard.write(payload) : undefined;
}

/** Copies plain text through the Mac app shell's clipboard when present, else `navigator.clipboard`. */
export function copyAppText(text: string, doc: Document = document): Promise<boolean> {
  return copyText(doc, text, nativeClipboard());
}
