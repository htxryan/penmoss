/**
 * File → Print… (A2054). The page gets ready first (its light colours, and the pictures further
 * down that are drawn as they are scrolled to), then asks for macOS's print panel. Only a page the
 * menu asked may, once.
 */
import type { WebContents } from 'electron';

interface Deps {
  readonly askPage: (contents: WebContents) => void;
  readonly log: (line: string) => void;
}

export interface Printing {
  /** File → Print… was chosen with this page in front. */
  ask(contents: WebContents): void;
  /** The page is ready: resolves once the panel is answered. */
  print(contents: WebContents): Promise<boolean>;
}

export function createPrinting({ askPage, log }: Deps): Printing {
  const asked = new WeakSet<WebContents>();
  return {
    ask(contents) {
      asked.add(contents);
      askPage(contents);
    },
    print(contents) {
      if (!asked.delete(contents)) return Promise.resolve(false);
      return new Promise((resolve) => {
        contents.print({}, (printed, reason) => {
          // Cancelling the panel is an answer, not a failure.
          if (!printed && !/cancel/i.test(reason)) log(`could not print: ${reason}`);
          resolve(printed);
        });
      });
    },
  };
}
