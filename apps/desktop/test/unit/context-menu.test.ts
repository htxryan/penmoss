import type { ContextMenuParams, MenuItemConstructorOptions, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  createContextMenus,
  textMenu,
  type ClickedText,
  type TextMenuActions,
} from '../../src/context-menu';

// A2050: the right-click menu for text, which Electron leaves to the app.

const CAN = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true };
const clicked = (over: Partial<ClickedText> = {}): ClickedText => ({
  misspelledWord: '',
  dictionarySuggestions: [],
  selectionText: '',
  linkURL: '',
  mediaType: 'none',
  hasImageContents: false,
  isEditable: false,
  editFlags: CAN,
  ...over,
});

const actions = () =>
  ({
    replace: vi.fn(),
    learn: vi.fn(),
    lookUp: vi.fn(),
    openLink: vi.fn(),
    copyLink: vi.fn(),
    copyImage: vi.fn(),
    edit: vi.fn(),
  }) satisfies TextMenuActions;

const labels = (items: MenuItemConstructorOptions[]) =>
  items.map((item) => (item.type === 'separator' ? '-' : item.label));
const choose = (items: MenuItemConstructorOptions[], label: string) =>
  (items.find((item) => item.label === label)!.click as unknown as () => void)();

describe('the right-click menu for text', () => {
  it('leads with a misspelled word’s suggestions, five at most, and Learn Spelling', () => {
    const act = actions();
    const items = textMenu(
      clicked({
        isEditable: true,
        misspelledWord: 'gardn',
        selectionText: 'gardn',
        dictionarySuggestions: ['garden', 'gardens', 'guard', 'gard', 'yarn', 'warden'],
      }),
      'darwin',
      act,
    );
    expect(labels(items)).toEqual([
      'garden',
      'gardens',
      'guard',
      'gard',
      'yarn',
      '-',
      'Learn Spelling',
      '-',
      'Look Up “gardn”',
      '-',
      'Cut',
      'Copy',
      'Paste',
      'Paste and Match Style',
      '-',
      'Select All',
    ]);
    choose(items, 'garden');
    choose(items, 'Learn Spelling');
    choose(items, 'Paste and Match Style');
    expect(act.replace).toHaveBeenCalledWith('garden');
    expect(act.learn).toHaveBeenCalledWith('gardn');
    expect(act.edit).toHaveBeenCalledWith('pasteAndMatchStyle');
  });

  it('says so when it has no suggestion', () => {
    const items = textMenu(
      clicked({ isEditable: true, misspelledWord: 'xqzt' }),
      'darwin',
      actions(),
    );
    expect(items[0]).toEqual({ label: 'No Guesses Found', enabled: false });
  });

  it('greys what cannot be done in an empty field', () => {
    const items = textMenu(
      clicked({
        isEditable: true,
        editFlags: { canCut: false, canCopy: false, canPaste: true, canSelectAll: false },
      }),
      'darwin',
      actions(),
    );
    const greyed = items.filter((item) => item.enabled === false);
    expect(greyed.map((item) => item.label)).toEqual(['Cut', 'Copy', 'Select All']);
  });

  it('offers Copy alone for text that can’t be edited, and Look Up on a Mac', () => {
    const long = clicked({ selectionText: 'A long passage\nabout the beds by the wall' });
    expect(labels(textMenu(long, 'darwin', actions()))).toEqual([
      'Look Up “A long passage about the…”',
      '-',
      'Copy',
    ]);
    expect(labels(textMenu(long, 'linux', actions()))).toEqual(['Copy']);
  });

  it('opens or copies a link that leaves Penmoss, never the address of a note', () => {
    const act = actions();
    const items = textMenu(clicked({ linkURL: 'https://example.com/a' }), 'darwin', act);
    expect(labels(items)).toEqual(['Open Link', 'Copy Link']);
    choose(items, 'Open Link');
    choose(items, 'Copy Link');
    expect(act.openLink).toHaveBeenCalledWith('https://example.com/a');
    expect(act.copyLink).toHaveBeenCalledWith('https://example.com/a');
    for (const linkURL of ['app://penmoss/notes/1', 'javascript:alert(1)', 'file:///etc/hosts']) {
      expect(textMenu(clicked({ linkURL }), 'darwin', act)).toEqual([]);
    }
  });

  it('copies a picture, and offers nothing on an empty part of a page', () => {
    const picture = clicked({ mediaType: 'image', hasImageContents: true });
    expect(labels(textMenu(picture, 'darwin', actions()))).toEqual(['Copy Image']);
    expect(textMenu(clicked(), 'darwin', actions())).toEqual([]);
  });
});

describe('who answers a right-click', () => {
  function setup() {
    let clickedOn: (event: unknown, params: ContextMenuParams) => void = () => undefined;
    const contents = {
      on: (_name: string, listener: typeof clickedOn) => {
        clickedOn = listener;
      },
      isDestroyed: () => false,
    } as unknown as WebContents;
    const deps = {
      platform: 'darwin' as const,
      popup: vi.fn(),
      tellPage: vi.fn(),
      openLink: vi.fn(),
      copyText: vi.fn(),
    };
    const menus = createContextMenus(deps);
    menus.watch(contents);
    const click = (over: object) =>
      clickedOn({}, {
        ...clicked({ isEditable: true }),
        frame: { parent: null },
        ...over,
      } as never);
    return { contents, deps, menus, click };
  }

  it('asks the page first, and shows the menu once when the page leaves it to main', () => {
    const { contents, deps, menus, click } = setup();
    click({ misspelledWord: 'gardn' });
    expect(deps.tellPage).toHaveBeenCalledWith(contents, { misspelled: true });
    expect(deps.popup).not.toHaveBeenCalled();
    menus.show(contents);
    menus.show(contents);
    expect(deps.popup).toHaveBeenCalledOnce();
    click({});
    expect(deps.tellPage).toHaveBeenLastCalledWith(contents, { misspelled: false });
  });

  it('shows a plugin frame’s menu at once', () => {
    const { deps, click } = setup();
    click({ frame: { parent: {} } });
    expect(deps.tellPage).not.toHaveBeenCalled();
    expect(deps.popup).toHaveBeenCalledOnce();
  });
});
