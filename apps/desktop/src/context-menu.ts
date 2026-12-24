/**
 * The right-click menu for text (A2050): spelling suggestions, Cut, Copy, Paste and Look Up, as
 * every Mac app has. Electron shows none of its own. The app's own menus (a note in the sidebar,
 * a tab, a table's header) come first: main hears only of a right-click the page left alone.
 *
 * The page answers for its own part: a right-click in a note with nothing selected opens Insert
 * Block, unless the word under it is misspelled, which only main is told. So main says what was
 * clicked (`contextMenu`), and the page asks for this menu (`contextMenuShow`) or opens its own.
 * A plugin's frame has no such say: its menu shows at once.
 */
import type { ContextMenuParams, MenuItemConstructorOptions, WebContents } from 'electron';

/** What a right-click landed on, as far as the menu needs it. */
export type ClickedText = Pick<
  ContextMenuParams,
  | 'misspelledWord'
  | 'dictionarySuggestions'
  | 'selectionText'
  | 'linkURL'
  | 'mediaType'
  | 'hasImageContents'
  | 'isEditable'
> & {
  readonly editFlags: Pick<
    ContextMenuParams['editFlags'],
    'canCut' | 'canCopy' | 'canPaste' | 'canSelectAll'
  >;
};

export interface TextMenuActions {
  replace(word: string): void;
  learn(word: string): void;
  lookUp(): void;
  openLink(url: string): void;
  copyLink(url: string): void;
  copyImage(): void;
  edit(what: 'cut' | 'copy' | 'paste' | 'pasteAndMatchStyle' | 'selectAll'): void;
}

const MAX_SUGGESTIONS = 5;
/** The longest selection named in Look Up “…”. */
const MAX_NAMED = 24;

function named(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > MAX_NAMED ? `${line.slice(0, MAX_NAMED).trimEnd()}…` : line;
}

/** The menu for what was clicked, in macOS's order; empty when there is nothing to offer. */
export function textMenu(
  clicked: ClickedText,
  platform: NodeJS.Platform,
  act: TextMenuActions,
): MenuItemConstructorOptions[] {
  const groups: MenuItemConstructorOptions[][] = [];
  const word = clicked.isEditable ? clicked.misspelledWord : '';
  if (word) {
    const guesses = clicked.dictionarySuggestions.slice(0, MAX_SUGGESTIONS);
    groups.push(
      guesses.length > 0
        ? guesses.map((guess) => ({ label: guess, click: () => act.replace(guess) }))
        : [{ label: 'No Guesses Found', enabled: false }],
      [{ label: 'Learn Spelling', click: () => act.learn(word) }],
    );
  }
  const selected = named(clicked.selectionText);
  if (selected && platform === 'darwin') {
    groups.push([{ label: `Look Up “${selected}”`, click: () => act.lookUp() }]);
  }
  const link = clicked.linkURL;
  // A link between notes is the page's own address: only one that leaves Penmoss is offered.
  if (/^(https?|mailto|tel):/i.test(link)) {
    groups.push([
      { label: 'Open Link', click: () => act.openLink(link) },
      { label: 'Copy Link', click: () => act.copyLink(link) },
    ]);
  }
  if (clicked.mediaType === 'image' && clicked.hasImageContents) {
    groups.push([{ label: 'Copy Image', click: () => act.copyImage() }]);
  }
  const { canCut, canCopy, canPaste, canSelectAll } = clicked.editFlags;
  if (clicked.isEditable) {
    groups.push(
      [
        { label: 'Cut', enabled: canCut, click: () => act.edit('cut') },
        { label: 'Copy', enabled: canCopy, click: () => act.edit('copy') },
        { label: 'Paste', enabled: canPaste, click: () => act.edit('paste') },
        {
          label: 'Paste and Match Style',
          enabled: canPaste,
          click: () => act.edit('pasteAndMatchStyle'),
        },
      ],
      [{ label: 'Select All', enabled: canSelectAll, click: () => act.edit('selectAll') }],
    );
  } else if (selected) {
    groups.push([{ label: 'Copy', enabled: canCopy, click: () => act.edit('copy') }]);
  }
  return groups.flatMap((group, index) =>
    index === 0 ? group : [{ type: 'separator' as const }, ...group],
  );
}

interface Deps {
  readonly platform: NodeJS.Platform;
  /** Shows the menu over the window the click was in. */
  readonly popup: (
    contents: WebContents,
    items: MenuItemConstructorOptions[],
    params: ContextMenuParams,
  ) => void;
  readonly tellPage: (contents: WebContents, clicked: { readonly misspelled: boolean }) => void;
  readonly openLink: (url: string) => void;
  readonly copyText: (text: string) => void;
}

export interface ContextMenus {
  watch(contents: WebContents): void;
  /** The page left the last right-click to main. */
  show(contents: WebContents): void;
}

export function createContextMenus(deps: Deps): ContextMenus {
  /** Each page's last right-click, until it is answered. */
  const asked = new WeakMap<WebContents, ContextMenuParams>();
  const open = (contents: WebContents, params: ContextMenuParams) => {
    const items = textMenu(params, deps.platform, {
      replace: (word) => contents.replaceMisspelling(word),
      learn: (word) => void contents.session.addWordToSpellCheckerDictionary(word),
      lookUp: () => contents.showDefinitionForSelection(),
      openLink: deps.openLink,
      copyLink: deps.copyText,
      copyImage: () => contents.copyImageAt(params.x, params.y),
      edit: (what) => contents[what](),
    });
    if (items.length > 0) deps.popup(contents, items, params);
  };
  return {
    watch(contents) {
      contents.on('context-menu', (_event, params) => {
        if (params.frame?.parent) {
          open(contents, params);
          return;
        }
        asked.set(contents, params);
        deps.tellPage(contents, { misspelled: params.isEditable && params.misspelledWord !== '' });
      });
    },
    show(contents) {
      const params = asked.get(contents);
      asked.delete(contents);
      if (params && !contents.isDestroyed()) open(contents, params);
    },
  };
}
