/**
 * The viewer's own menu and dialogs (PEN-297 T6), drawn like the app's from the tokens every
 * frame gets. The frame is sandboxed to scripts only, so `prompt` and `confirm` don't exist in
 * it: these take their place.
 */

/** An element with its class, attributes and children. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) made.setAttribute(name, value);
  made.append(...children);
  return made;
}

export interface MenuEntry {
  readonly label: string;
  readonly testId: string;
  readonly danger?: boolean;
  readonly run: () => void;
}

let openMenu: { readonly close: () => void } | null = null;

/** A menu under `anchor`; Escape, a click elsewhere or a choice closes it, focus goes back. */
export function showMenu(anchor: HTMLElement, label: string, entries: readonly MenuEntry[]): void {
  openMenu?.close();
  const menu = el('div', { class: 'menu', role: 'menu', 'aria-label': label });
  const close = () => {
    menu.remove();
    document.removeEventListener('pointerdown', outside, true);
    anchor.setAttribute('aria-expanded', 'false');
    if (openMenu?.close === close) openMenu = null;
  };
  const outside = (event: Event) => {
    if (!menu.contains(event.target as Node) && event.target !== anchor) close();
  };
  for (const entry of entries) {
    const item = el(
      'button',
      {
        type: 'button',
        role: 'menuitem',
        class: entry.danger ? 'menu-item danger' : 'menu-item',
        'data-testid': entry.testId,
      },
      entry.label,
    );
    item.addEventListener('click', () => {
      close();
      anchor.focus();
      entry.run();
    });
    menu.append(item);
  }
  menu.addEventListener('keydown', (event) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role=menuitem]')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      anchor.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    }
  });
  const box = anchor.getBoundingClientRect();
  menu.style.top = `${box.bottom + 2}px`;
  menu.style.right = `${Math.max(4, window.innerWidth - box.right)}px`;
  document.body.append(menu);
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', outside, true);
  openMenu = { close };
  menu.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
}

/**
 * A dialog asking for a name (New File…, Rename File…): resolves with what was typed, checked by
 * `problem`, or null for Cancel.
 */
export function askName(options: {
  readonly title: string;
  readonly label: string;
  readonly value: string;
  readonly submit: string;
  readonly testId: string;
  readonly problem: (value: string) => string | null;
}): Promise<string | null> {
  return new Promise((resolve) => {
    const field = el('input', {
      class: 'field',
      type: 'text',
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-label': options.label,
      'data-testid': `${options.testId}-field`,
    });
    field.value = options.value;
    const why = el('p', { class: 'dialog-problem', role: 'alert' });
    const cancel = el('button', { type: 'button', class: 'btn' }, 'Cancel');
    const submit = el(
      'button',
      { type: 'submit', class: 'btn primary', 'data-testid': `${options.testId}-submit` },
      options.submit,
    );
    const form = el(
      'form',
      { method: 'dialog' },
      el('h2', { class: 'dialog-title' }, options.title),
      el('label', { class: 'dialog-label' }, options.label, field),
      why,
      el('div', { class: 'dialog-actions' }, cancel, submit),
    );
    const dialog = el('dialog', { class: 'dialog', 'data-testid': options.testId }, form);
    const done = (value: string | null) => {
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    cancel.addEventListener('click', () => done(null));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      done(null);
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = field.value.trim();
      const problem = options.problem(value);
      why.textContent = problem ?? '';
      if (problem) {
        field.setAttribute('aria-invalid', 'true');
        field.focus();
        return;
      }
      done(value);
    });
    document.body.append(dialog);
    dialog.showModal();
    field.focus();
    const dot = field.value.lastIndexOf('.');
    field.setSelectionRange(0, dot > 0 ? dot : field.value.length);
  });
}

/** A question with Cancel and a destructive answer (Delete File?): true for the answer. */
export function confirmDanger(options: {
  readonly title: string;
  readonly body: string;
  readonly submit: string;
  readonly testId: string;
}): Promise<boolean> {
  return new Promise((resolve) => {
    const cancel = el('button', { type: 'button', class: 'btn' }, 'Cancel');
    const submit = el(
      'button',
      { type: 'submit', class: 'btn danger', 'data-testid': `${options.testId}-submit` },
      options.submit,
    );
    const form = el(
      'form',
      { method: 'dialog' },
      el('h2', { class: 'dialog-title' }, options.title),
      el('p', { class: 'dialog-body' }, options.body),
      el('div', { class: 'dialog-actions' }, cancel, submit),
    );
    const dialog = el('dialog', { class: 'dialog', 'data-testid': options.testId }, form);
    const done = (answer: boolean) => {
      dialog.close();
      dialog.remove();
      resolve(answer);
    };
    cancel.addEventListener('click', () => done(false));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      done(false);
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      done(true);
    });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}
