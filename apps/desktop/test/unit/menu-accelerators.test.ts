import { describe, expect, it, vi } from 'vitest';
import {
  dockMenuTemplate,
  inCapture,
  menuTemplate,
  parseMenus,
  toAccelerator,
  type MenuModel,
} from '../../src/menu';

describe('menu accelerators', () => {
  it('turns registry combinations into Electron accelerators', () => {
    expect(toAccelerator('Mod+Alt+N')).toBe('CommandOrControl+Alt+N');
    expect(toAccelerator('Mod+Ctrl+Shift+7')).toBe('CommandOrControl+Control+Shift+7');
    expect(toAccelerator('Mod+/')).toBe('CommandOrControl+/');
    expect(toAccelerator('Mod++')).toBe('CommandOrControl+Plus');
    expect(toAccelerator('Alt+Up')).toBe('Alt+Up');
    expect(toAccelerator('F2')).toBe('F2');
    expect(toAccelerator('Mod+Enter')).toBe('CommandOrControl+Return');
    expect(toAccelerator('Meta+K')).toBeNull();
    expect(toAccelerator('Mod+Ä')).toBeNull();
  });

  const menus: MenuModel[] = [
    { label: 'Penmoss', groups: [[{ id: 'app.settings', title: 'Settings', keys: ['Mod+,'] }]] },
    {
      label: 'File',
      groups: [
        [{ id: 'note.new', title: 'New note', keys: ['Mod+Alt+N'] }],
        [{ id: 'note.delete', title: 'Move to Trash', keys: [] }],
      ],
    },
    {
      label: 'Edit',
      groups: [
        [{ id: 'editor.undo', title: 'Undo', keys: ['Mod+Z'] }],
        [{ id: 'copy-markdown', title: 'Copy as Markdown', keys: ['Mod+Shift+C'] }],
      ],
    },
  ];

  it('keeps Quick Capture’s menu commands off the note and the tab behind it (A2049)', () => {
    expect(inCapture('editor.undo')).toBe('undo');
    expect(inCapture('editor.redo')).toBe('redo');
    expect(inCapture('tab.close')).toBe('hide');
    for (const id of ['editor.bold', 'copy-markdown', 'note.delete', 'pane.close', 'app.capture']) {
      expect(inCapture(id), id).toBe('nothing');
    }
    for (const id of ['app.settings', 'note.new', 'tab.new', 'journal.today', 'theme.toggleDark']) {
      expect(inCapture(id), id).toBe('main');
    }
  });

  it('puts items that name a submenu in one, where the first of them is', () => {
    const item = (id: string, submenu?: string) => ({
      id,
      title: id,
      keys: [],
      ...(submenu ? { submenu } : {}),
    });
    const model = parseMenus([
      { label: 'Insert', groups: [[item('a'), item('b', 'More'), item('c'), item('d', 'More')]] },
    ]);
    const insert = menuTemplate(model!, {
      platform: 'darwin',
      appName: 'Penmoss',
      devTools: false,
      onCommand: () => undefined,
    }).find((menu) => menu.label === 'Insert')!.submenu as Electron.MenuItemConstructorOptions[];
    expect(insert.map((each) => each.label)).toEqual(['a', 'More', 'c']);
    const more = insert[1]!.submenu as Electron.MenuItemConstructorOptions[];
    expect(more.map((each) => each.id)).toEqual(['b', 'd']);
    const bad = [{ ...item('a'), submenu: 1 }];
    expect(parseMenus([{ label: 'Insert', groups: [bad] }])).toBeNull();
  });

  it('surrounds the page’s command menus with the system’s own items on a Mac', () => {
    const chosen: Array<[string, string | null]> = [];
    const template = menuTemplate(menus, {
      platform: 'darwin',
      appName: 'Penmoss',
      devTools: false,
      onCommand: (id, accelerator) => chosen.push([id, accelerator]),
    });
    expect(template.map((menu) => menu.label ?? menu.role)).toEqual([
      'Penmoss',
      'File',
      'Edit',
      'View',
      'Window',
      'Help',
    ]);
    // The system's Window menu, which lists the open windows (role `window`).
    expect(template[4]!.role).toBe('window');
    const app = template[0]!.submenu as Electron.MenuItemConstructorOptions[];
    expect(app.map((item) => item.role ?? item.id ?? item.type)).toEqual([
      'about',
      'separator',
      'app.settings',
      'separator',
      'services',
      'separator',
      'hide',
      'hideOthers',
      'unhide',
      'separator',
      'quit',
    ]);
    const edit = template[2]!.submenu as Electron.MenuItemConstructorOptions[];
    expect(edit.map((item) => item.role ?? item.id ?? item.type)).toEqual([
      'editor.undo',
      'separator',
      'cut',
      'copy',
      'paste',
      'pasteAndMatchStyle',
      'selectAll',
      'separator',
      'copy-markdown',
    ]);
    const file = template[1]!.submenu as Electron.MenuItemConstructorOptions[];
    expect(file[0]).toMatchObject({
      id: 'note.new',
      label: 'New note',
      accelerator: 'CommandOrControl+Alt+N',
    });
    expect(file[2]).not.toHaveProperty('accelerator');
    // A click runs the command; a shortcut the menu took says so.
    type Click = (
      item: unknown,
      window: unknown,
      event?: { triggeredByAccelerator?: boolean },
    ) => void;
    (file[0]!.click as unknown as Click)(null, null, { triggeredByAccelerator: false });
    (file[0]!.click as unknown as Click)(null, null, { triggeredByAccelerator: true });
    (file[0]!.click as unknown as Click)(null, null);
    expect(chosen).toEqual([
      ['note.new', null],
      ['note.new', 'CommandOrControl+Alt+N'],
      ['note.new', null],
    ]);
  });

  // T45 (A712): Window → Penmoss shows the main window, also when only note windows are open.
  it('puts Penmoss in the Window menu, for the main window', () => {
    let shown = 0;
    for (const platform of ['darwin', 'linux'] as const) {
      const template = menuTemplate(menus, {
        platform,
        appName: 'Penmoss',
        devTools: false,
        onCommand: () => undefined,
        onShowMain: () => shown++,
      });
      const window = template.find((menu) => menu.label === 'Window')!
        .submenu as Electron.MenuItemConstructorOptions[];
      expect(window.map((item) => item.role ?? item.id ?? item.type)).toEqual(
        platform === 'darwin'
          ? ['minimize', 'zoom', 'separator', 'window.main', 'separator', 'front']
          : ['minimize', 'close', 'separator', 'window.main'],
      );
      const main = window.find((item) => item.id === 'window.main')!;
      expect(main.label).toBe('Penmoss');
      (main.click as unknown as () => void)();
    }
    expect(shown).toBe(2);
  });

  it('lists the windows minimized out of sight in the Window and Dock menus, each brought back by a click', () => {
    const shown: string[] = [];
    const minimized = [
      { id: 4, title: 'Garden – Penmoss', show: () => shown.push('garden') },
      { id: 7, title: 'Seeds\n – Penmoss', show: () => shown.push('seeds') },
    ];
    const template = menuTemplate(menus, {
      platform: 'darwin',
      appName: 'Penmoss',
      devTools: false,
      onCommand: () => undefined,
      onShowMain: () => undefined,
      minimized,
    });
    const items = template.find((menu) => menu.label === 'Window')!
      .submenu as Electron.MenuItemConstructorOptions[];
    expect(items.map((item) => item.role ?? item.label ?? item.type)).toEqual([
      'minimize',
      'zoom',
      'separator',
      'Penmoss',
      'Garden – Penmoss',
      'Seeds – Penmoss',
      'separator',
      'front',
    ]);
    (items[5]!.click as unknown as () => void)();
    const dock = dockMenuTemplate(minimized, () => shown.push('capture'));
    expect(dock.map((item) => item.label ?? item.type)).toEqual([
      'Garden – Penmoss',
      'Seeds – Penmoss',
      'separator',
      'Quick Capture',
    ]);
    for (const item of [dock[0]!, dock[3]!]) (item.click as unknown as () => void)();
    expect(shown).toEqual(['seeds', 'garden', 'capture']);
    expect(dockMenuTemplate([], () => undefined).map((item) => item.label)).toEqual([
      'Quick Capture',
    ]);
  });

  // PEN-140 (A1503): a window with tabs closes a tab on ⌘W; Close Window takes ⇧⌘W.
  it('makes ⇧⌘W Close Window, and adds the tab items to Window, in a window with tabs', () => {
    const tabbed = menuTemplate(
      [
        {
          label: 'File',
          groups: [
            [
              { id: 'tab.new', title: 'New Tab', keys: ['Mod+T'] },
              { id: 'tab.close', title: 'Close Tab', keys: ['Mod+W'] },
            ],
          ],
        },
        {
          label: 'Window',
          groups: [[{ id: 'tab.next', title: 'Show Next Tab', keys: ['Ctrl+Tab'] }]],
        },
      ],
      { platform: 'darwin', appName: 'Penmoss', devTools: false, onCommand: () => undefined },
    );
    const file = tabbed.find((menu) => menu.label === 'File')!
      .submenu as Electron.MenuItemConstructorOptions[];
    expect(file.find((item) => item.id === 'tab.close')?.accelerator).toBe('CommandOrControl+W');
    const close = file.find((item) => item.role === 'close')!;
    expect(close.label).toBe('Close Window');
    expect(close.accelerator).toBe('Shift+CommandOrControl+W');
    const window = tabbed.find((menu) => menu.label === 'Window')!
      .submenu as Electron.MenuItemConstructorOptions[];
    expect(window.find((item) => item.id === 'tab.next')?.accelerator).toBe('Control+Tab');

    // A note window's page sends no Close Tab: ⌘W closes the window, as before.
    const plain = menuTemplate(
      [{ label: 'File', groups: [[{ id: 'tab.new', title: 'New Tab', keys: ['Mod+T'] }]] }],
      { platform: 'darwin', appName: 'Penmoss', devTools: false, onCommand: () => undefined },
    );
    const plainFile = plain.find((menu) => menu.label === 'File')!
      .submenu as Electron.MenuItemConstructorOptions[];
    expect(plainFile.find((item) => item.role === 'close')).toEqual({ role: 'close' });
  });

  it('ends File with Print…, which has no shortcut: ⌘P is Quick Open (A2054)', () => {
    const onPrint = vi.fn();
    const template = menuTemplate(menus, {
      platform: 'darwin',
      appName: 'Penmoss',
      devTools: false,
      onCommand: () => undefined,
      onPrint,
    });
    const file = template.find((menu) => menu.label === 'File')!
      .submenu as Electron.MenuItemConstructorOptions[];
    const print = file.at(-1)!;
    expect(print.label).toBe('Print…');
    expect(print.accelerator).toBeUndefined();
    (print.click as () => void)();
    expect(onPrint).toHaveBeenCalledOnce();
  });

  it('zooms from View with ⌘0, ⌘+ (⌘= too) and ⌘− (A2056)', () => {
    const onZoom = vi.fn();
    const template = menuTemplate(menus, {
      platform: 'darwin',
      appName: 'Penmoss',
      devTools: false,
      onCommand: () => undefined,
      onZoom,
    });
    const view = template.find((menu) => menu.label === 'View')!
      .submenu as Electron.MenuItemConstructorOptions[];
    const zoom = view.filter((item) => item.id?.startsWith('view.zoom.'));
    expect(zoom.filter((item) => item.visible !== false).map((item) => item.label)).toEqual([
      'Actual Size',
      'Zoom In',
      'Zoom Out',
    ]);
    expect(zoom.map((item) => item.accelerator)).toEqual([
      'CommandOrControl+0',
      'CommandOrControl+Plus',
      'CommandOrControl+=',
      'CommandOrControl+-',
    ]);
    for (const item of zoom) (item.click as () => void)();
    expect(onZoom.mock.calls).toEqual([['reset'], ['in'], ['in'], ['out']]);
  });

  // PEN-140 (A1503): Close Tab, Close Other Tabs and Close Window are one closing group.
  it('ends the group Close Tab is in with Close Window, after the File menu’s other groups', () => {
    const template = menuTemplate(
      [
        {
          label: 'File',
          groups: [
            [
              { id: 'note.new', title: 'New Note', keys: [] },
              { id: 'tab.new', title: 'New Tab', keys: ['Mod+T'] },
            ],
            [{ id: 'note.delete', title: 'Move to Trash', keys: [] }],
            [
              { id: 'tab.close', title: 'Close Tab', keys: ['Mod+W'] },
              { id: 'tab.closeOthers', title: 'Close Other Tabs', keys: [] },
            ],
          ],
        },
      ],
      { platform: 'darwin', appName: 'Penmoss', devTools: false, onCommand: () => undefined },
    );
    const file = template[1]!.submenu as Electron.MenuItemConstructorOptions[];
    expect(file.map((item) => item.label ?? item.type)).toEqual([
      'New Note',
      'New Tab',
      'separator',
      'Move to Trash',
      'separator',
      'Close Tab',
      'Close Other Tabs',
      'Close Window',
    ]);
  });

  // T39 pass 2 (A526): what cannot run now is greyed out, as in any Mac app.
  it('greys out an item the page says cannot run now', () => {
    const template = menuTemplate(
      [
        {
          label: 'File',
          groups: [
            [
              { id: 'note.new', title: 'New note', keys: ['Mod+Alt+N'] },
              { id: 'note.delete', title: 'Move to Trash', keys: [], enabled: false },
            ],
          ],
        },
      ],
      { platform: 'darwin', appName: 'Penmoss', devTools: false, onCommand: () => undefined },
    );
    const file = template[1]!.submenu as Electron.MenuItemConstructorOptions[];
    expect(file.slice(0, 2).map((item) => [item.id, item.enabled])).toEqual([
      ['note.new', true],
      ['note.delete', false],
    ]);
  });

  it('puts Settings and Quit in File elsewhere, and development tools only in development', () => {
    const template = menuTemplate(menus, {
      platform: 'linux',
      appName: 'Penmoss',
      devTools: true,
      onCommand: () => undefined,
    });
    expect(template[0]!.label).toBe('File');
    const file = template[0]!.submenu as Electron.MenuItemConstructorOptions[];
    expect(file.map((item) => item.role ?? item.id ?? item.type).slice(-2)).toEqual([
      'app.settings',
      'quit',
    ]);
    const view = template.find((menu) => menu.label === 'View')!
      .submenu as Electron.MenuItemConstructorOptions[];
    expect(view.map((item) => item.role)).toContain('toggleDevTools');
  });
});
