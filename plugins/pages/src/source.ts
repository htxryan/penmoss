/**
 * Source (PEN-297 T6): a page's files, one tab each (a list on a phone), the open one in
 * CodeMirror, edited live with others and agents; File Actions adds, uploads, renames, deletes
 * and sets the entry.
 */
import { Annotation, Transaction, type ChangeSet, type EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { commentGutter, setLineThreads, threadsOnFile, type ShownThread } from './comments';
import { fileState } from './editor';
import { LiveFile, type Bridge, type FileEvent } from './live';
import { askName, confirmDanger, el, showMenu } from './ui';

/** A file of the page as `item.files.list` gives it. */
interface Listed {
  readonly path: string;
  readonly kind: 'text' | 'attachment';
}

/** A change shown because someone else made it, not to be sent back. */
const theirs = Annotation.define<boolean>();

/** The most files kept open (their undo history) at once. */
const KEEP_OPEN = 40;

const DEFAULT_ENTRY = 'index.html';

/** Why `path` can't name a new file of the page, or null. */
export function pathProblem(path: string, taken: ReadonlySet<string>): string | null {
  if (path === '') return 'Give the file a name.';
  if (path.length > 200) return 'That name is too long.';
  if (path.startsWith('/') || path.includes('\\'))
    return 'Use a relative path, such as css/site.css.';
  const parts = path.split('/');
  if (parts.some((part) => part === '' || part === '..' || part === '.' || part.startsWith('.'))) {
    return 'No part of the path can be empty or start with a dot.';
  }
  if (taken.has(path)) return `The page has a file “${path}” already.`;
  return null;
}

export class Source {
  private files: Listed[] = [];
  private entry = DEFAULT_ENTRY;
  private current: string | null = null;
  private readonly states = new Map<string, EditorState>();
  private readonly live = new Map<string, LiveFile>();
  private readonly view: EditorView;
  private readonly tabs: HTMLElement;
  private readonly picker: HTMLSelectElement;
  private readonly code: HTMLElement;
  private readonly note: HTMLElement;
  private readonly status: HTMLElement;
  private readonly upload: HTMLInputElement;
  private readonly comment: HTMLButtonElement;
  /** The item's threads, for the gutter's markers (PEN-297 T8). */
  private threads: readonly ShownThread[] = [];

  constructor(
    root: HTMLElement,
    private readonly bridge: Bridge,
    /** The page's files changed here (the preview reloads). */
    private readonly edited: () => void,
  ) {
    this.tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Files' });
    this.picker = el('select', {
      class: 'picker',
      'aria-label': 'File',
      'data-testid': 'page-file-picker',
    });
    this.picker.addEventListener('change', () => void this.show(this.picker.value));
    const actions = el(
      'button',
      {
        type: 'button',
        class: 'icon-btn',
        'aria-label': 'File Actions',
        title: 'File Actions',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'data-testid': 'page-file-actions',
      },
      '⋯',
    );
    actions.addEventListener('click', () => this.menu(actions));
    // Comment on the lines selected, or the caret's line (PEN-297 T8); shown once comments are.
    this.comment = el(
      'button',
      {
        type: 'button',
        class: 'text-btn',
        title: 'Comment on the Selected Lines',
        hidden: '',
        'data-testid': 'page-comment-lines',
      },
      'Comment',
    );
    this.comment.addEventListener('click', () => void this.commentOnLines());
    this.upload = el('input', {
      type: 'file',
      multiple: '',
      hidden: '',
      'data-testid': 'page-upload',
    });
    this.upload.addEventListener('change', () => void this.uploadChosen());
    this.code = el('div', { class: 'code', 'data-testid': 'page-source' });
    this.note = el('p', { class: 'code-note', hidden: '' });
    this.status = el('div', { class: 'strip', 'data-testid': 'page-source-status' });
    root.append(
      el('div', { class: 'files' }, this.tabs, this.picker, this.comment, actions, this.upload),
      this.code,
      this.note,
      this.status,
    );
    this.view = new EditorView({ parent: this.code });
  }

  /** The file list again (files were added, renamed or removed somewhere). */
  async refresh(): Promise<void> {
    this.files = ((await this.bridge.call('item.files.list')) as Listed[]).filter(
      (file) => file.path !== 'penmoss-data.json',
    );
    this.entry = await this.readEntry();
    const paths = new Set(this.files.map((file) => file.path));
    for (const [path, live] of this.live) {
      if (!paths.has(path)) {
        live.close();
        this.live.delete(path);
        this.states.delete(path);
      }
    }
    this.drawTabs();
    if (!this.current || !paths.has(this.current)) {
      const first = paths.has(this.entry) ? this.entry : this.files[0]?.path;
      if (first) await this.show(first);
      else this.showNothing();
    }
  }

  /** The item's threads changed: the gutter's markers follow. */
  setThreads(threads: readonly ShownThread[]): void {
    this.threads = threads;
    this.comment.hidden = false;
    for (const [path, state] of this.states) {
      const effects = setLineThreads.of(threadsOnFile(threads, path));
      if (path === this.current) this.view.dispatch({ effects });
      else this.states.set(path, state.update({ effects }).state);
    }
  }

  /** Shows lines of a file, selected and scrolled to: a thread picked in Comments. */
  async reveal(file: string, lines: { readonly from: number; readonly to: number }): Promise<void> {
    if (this.current !== file) await this.show(file);
    if (this.current !== file || this.code.hidden) return;
    const doc = this.view.state.doc;
    const from = doc.line(Math.min(Math.max(1, lines.from), doc.lines)).from;
    const to = doc.line(Math.min(Math.max(1, lines.to), doc.lines)).to;
    this.view.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: 'center' }),
    });
  }

  /** Opens the app's Comments on the lines selected, or the caret's line. */
  private async commentOnLines(): Promise<void> {
    const path = this.current;
    if (!path || this.code.hidden) return;
    // The host counts in the file as it has it: what was typed here gets there first.
    for (let waited = 0; !this.settled && waited < 2000; waited += 50) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const { from, to } = this.view.state.selection.main;
    try {
      await this.bridge.call('comments.compose', { file: path, from, to });
    } catch (error) {
      void this.bridge.call('ui.toast', {
        text: error instanceof Error ? error.message : String(error),
        tone: 'error',
      });
    }
  }

  /** Someone else's change to an open file. */
  heard(event: FileEvent): void {
    this.live.get(event.path)?.remote(event);
  }

  /** Whether every edit made here has reached the item. */
  get settled(): boolean {
    return [...this.live.values()].every((live) => live.settled);
  }

  /** Opens `path` in the editor. */
  async show(path: string): Promise<void> {
    const file = this.files.find((each) => each.path === path);
    if (!file) return;
    this.current = path;
    this.drawTabs();
    if (file.kind === 'attachment') {
      this.code.hidden = true;
      this.comment.disabled = true;
      this.note.hidden = false;
      this.note.textContent = `${path} is a file the page loads, such as a picture or a font. It can’t be edited here.`;
      this.status.textContent = path;
      return;
    }
    this.code.hidden = false;
    this.comment.disabled = false;
    this.note.hidden = true;
    let state: EditorState | null | undefined = this.states.get(path);
    if (!state) {
      state = await this.open(path);
      if (!state || this.current !== path) return;
    }
    this.view.setState(state);
    this.drawStatus();
  }

  private showNothing(): void {
    this.current = null;
    this.code.hidden = true;
    this.note.hidden = false;
    this.note.textContent = 'This page has no files. Add one with File Actions.';
    this.status.textContent = '';
  }

  private async open(path: string): Promise<EditorState | null> {
    // CodeMirror keeps lines apart with \n alone: a file with \r is written so first.
    const raw = (await this.bridge.call('item.files.read', { path })) as string;
    if (/\r/.test(raw)) {
      await this.bridge.call('item.files.write', { path, text: raw.replace(/\r\n?/g, '\n') });
    }
    const live = new LiveFile(
      this.bridge,
      path,
      (changes) => this.applyTheirs(path, changes),
      () => {
        this.live.delete(path);
        this.states.delete(path);
        if (this.current === path) {
          this.current = null;
          void this.refresh();
        }
      },
    );
    let text: string;
    try {
      text = await live.open();
    } catch {
      return null;
    }
    const made = fileState(path, text, [
      commentGutter((thread) => {
        void this.bridge.call('comments.reveal', { thread }).catch(() => undefined);
      }),
      EditorView.updateListener.of((update) => {
        this.states.set(path, update.state);
        if (update.selectionSet && this.current === path) this.drawStatus();
        if (!update.docChanged) return;
        if (update.transactions.some((tr) => tr.annotation(theirs))) return;
        live.local(update.changes);
        this.edited();
      }),
    ]);
    const state = made.update({
      effects: setLineThreads.of(threadsOnFile(this.threads, path)),
    }).state;
    this.live.set(path, live);
    this.states.set(path, state);
    if (this.live.size > KEEP_OPEN) {
      const [oldest] = [...this.live.keys()].filter((each) => each !== path);
      if (oldest) {
        this.live.get(oldest)?.close();
        this.live.delete(oldest);
        this.states.delete(oldest);
      }
    }
    return state;
  }

  private applyTheirs(path: string, changes: ChangeSet): void {
    const spec = {
      changes,
      annotations: [theirs.of(true), Transaction.addToHistory.of(false)],
    };
    if (this.current === path) {
      this.view.dispatch(spec);
    } else {
      const state = this.states.get(path);
      if (state) this.states.set(path, state.update(spec).state);
    }
  }

  private drawTabs(): void {
    this.tabs.replaceChildren(
      ...this.files.map((file) => {
        const tab = el(
          'button',
          {
            type: 'button',
            role: 'tab',
            class: 'tab',
            'aria-selected': String(file.path === this.current),
            'data-testid': 'page-file-tab',
            'data-path': file.path,
          },
          file.path,
        );
        if (file.path === this.entry) {
          tab.append(
            el('span', { class: 'badge', title: 'The file the page opens with' }, 'Entry'),
          );
        }
        tab.addEventListener('click', () => void this.show(file.path));
        return tab;
      }),
    );
    this.picker.replaceChildren(
      ...this.files.map((file) => {
        const option = el('option', { value: file.path }, file.path);
        option.selected = file.path === this.current;
        return option;
      }),
    );
  }

  private drawStatus(): void {
    if (!this.current) return;
    const state = this.view.state;
    const line = state.doc.lineAt(state.selection.main.head).number;
    const entry = this.current === this.entry ? ' · Entry' : '';
    this.status.textContent = `${this.current}${entry} · Line ${line}`;
  }

  private async readEntry(): Promise<string> {
    try {
      const text = (await this.bridge.call('item.files.read', { path: 'page.json' })) as string;
      const entry = (JSON.parse(text) as { entry?: unknown }).entry;
      if (typeof entry === 'string' && this.files.some((file) => file.path === entry)) return entry;
    } catch {
      // No page.json, or not JSON: the default.
    }
    return DEFAULT_ENTRY;
  }

  private menu(anchor: HTMLElement): void {
    const current = this.current;
    const taken = () => new Set(this.files.map((file) => file.path));
    showMenu(anchor, 'File Actions', [
      {
        label: 'New File…',
        testId: 'page-new-file',
        run: () =>
          void askName({
            title: 'New File',
            label: 'Name',
            value: '',
            submit: 'Create File',
            testId: 'page-new-file-dialog',
            problem: (value) => pathProblem(value, taken()),
          }).then(async (path) => {
            if (!path) return;
            await this.bridge.call('item.files.write', { path, text: '' });
            await this.refresh();
            await this.show(path);
            this.view.focus();
            this.edited();
          }),
      },
      { label: 'Add Files…', testId: 'page-add-files', run: () => this.upload.click() },
      ...(current
        ? [
            {
              label: `Rename ${current}…`,
              testId: 'page-rename-file',
              run: () =>
                void askName({
                  title: 'Rename File',
                  label: 'Name',
                  value: current,
                  submit: 'Rename',
                  testId: 'page-rename-dialog',
                  problem: (value) => (value === current ? null : pathProblem(value, taken())),
                }).then(async (to) => {
                  if (!to || to === current) return;
                  await this.bridge.call('item.files.rename', { from: current, to });
                  if (this.entry === current) await this.setEntry(to);
                  this.current = to;
                  await this.refresh();
                  await this.show(to);
                  this.edited();
                }),
            },
            ...(current !== this.entry && /\.html?$/i.test(current)
              ? [
                  {
                    label: 'Open With This File',
                    testId: 'page-set-entry',
                    run: () =>
                      void this.setEntry(current).then(async () => {
                        await this.refresh();
                        this.edited();
                      }),
                  },
                ]
              : []),
            {
              label: `Delete ${current}…`,
              testId: 'page-delete-file',
              danger: true,
              run: () =>
                void confirmDanger({
                  title: `Delete ${current}?`,
                  body: 'It goes from the page. Version History keeps the page as it was.',
                  submit: 'Delete',
                  testId: 'page-delete-dialog',
                }).then(async (yes) => {
                  if (!yes) return;
                  await this.bridge.call('item.files.delete', { path: current });
                  this.current = null;
                  await this.refresh();
                  this.edited();
                }),
            },
          ]
        : []),
    ]);
  }

  /** Makes page.json name `entry` as the file the page opens with. */
  private async setEntry(entry: string): Promise<void> {
    let settings: Record<string, unknown> = {};
    try {
      const text = (await this.bridge.call('item.files.read', { path: 'page.json' })) as string;
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        settings = parsed as Record<string, unknown>;
      }
    } catch {
      // A new page.json.
    }
    settings['entry'] = entry;
    await this.bridge.call('item.files.write', {
      path: 'page.json',
      text: `${JSON.stringify(settings, null, 2)}\n`,
    });
  }

  private async uploadChosen(): Promise<void> {
    const chosen = [...(this.upload.files ?? [])];
    this.upload.value = '';
    const taken = new Set(this.files.map((file) => file.path));
    let last: string | null = null;
    for (const file of chosen) {
      const name = file.name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '') || 'file';
      let path = `assets/${name}`;
      for (let n = 2; taken.has(path); n++) {
        path = `assets/${name.replace(/(\.[^.]*)?$/, `-${n}$1`)}`;
      }
      taken.add(path);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await this.bridge.call('item.files.upload', { path, bytes });
        last = path;
      } catch (error) {
        void this.bridge.call('ui.toast', {
          text: `${file.name} couldn’t be added: ${error instanceof Error ? error.message : String(error)}`,
          tone: 'error',
        });
      }
    }
    if (last) {
      await this.refresh();
      await this.show(last);
      this.edited();
    }
  }
}
