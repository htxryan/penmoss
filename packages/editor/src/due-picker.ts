/**
 * The due date menu (PEN-434): today, tomorrow and next week, a month to pick any day from, and
 * Remove Date. One menu for a task in a note (Mac, browser and Android) and on the Tasks page, so
 * it is plain DOM with no editor in it. Focus moves in; ↑ and ↓ go through the days offered and on
 * into the month, where the arrows move by a day or a week and Page Up and Page Down by a month;
 * Tab stays in it, Escape closes it, and focus goes back to what opened it.
 */
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom';
import {
  addDays,
  addMonths,
  isoWeekday,
  longDate,
  monthGrid,
  monthTitle,
  parsePlainDate,
  type PlainDate,
} from '@penmoss/core/periodic';
import { dueChoices } from '@penmoss/core/task-due';
import { lineIcon } from './icons';

export interface DuePickerAsk {
  /** What it opens under. */
  readonly anchor: { getBoundingClientRect(): DOMRect; contextElement?: Element };
  readonly today: PlainDate;
  /** The date now, `2026-12-24`; null without one. */
  readonly due: string | null;
  /** A day picked, or null for Remove Date. The menu has closed by then. */
  readonly pick: (due: string | null) => void;
  /** Gives focus back as it closes; not called for a press elsewhere. */
  readonly refocus: () => void;
  /** It closed, by any way. */
  readonly closed?: () => void;
}

const DAY_HEADS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** Where an arrow key goes from a day in the month; null for a key it does not take. */
function dayAfterKey(day: PlainDate, key: string): PlainDate | null {
  switch (key) {
    case 'ArrowLeft':
      return addDays(day, -1);
    case 'ArrowRight':
      return addDays(day, 1);
    case 'ArrowUp':
      return addDays(day, -7);
    case 'ArrowDown':
      return addDays(day, 7);
    case 'Home':
      return addDays(day, 1 - isoWeekday(day));
    case 'End':
      return addDays(day, 7 - isoWeekday(day));
    case 'PageUp':
      return addMonths(day, -1);
    case 'PageDown':
      return addMonths(day, 1);
    default:
      return null;
  }
}

let pickers = 0;

export class DuePicker {
  readonly element: HTMLDivElement;
  private readonly id = `pm-due-${(pickers += 1)}`;
  private readonly month: HTMLDivElement;
  private ask: DuePickerAsk | null = null;
  /** The day Tab reaches in the month, and the month shown is its. */
  private day!: PlainDate;
  private stopPlacing: (() => void) | null = null;

  constructor(private readonly doc: Document) {
    this.element = doc.createElement('div');
    this.element.className = 'pm-due-picker';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', 'Due Date');
    this.element.dataset['testid'] = 'due-picker';
    this.element.addEventListener('keydown', this.onKeyDown);
    this.month = doc.createElement('div');
    this.month.className = 'pm-due-month';
  }

  get isOpen(): boolean {
    return this.ask !== null;
  }

  open(ask: DuePickerAsk): void {
    this.close(false);
    this.ask = ask;
    this.day = (ask.due ? parsePlainDate(ask.due) : null) ?? ask.today;
    this.render(ask);
    this.doc.body.append(this.element);
    this.doc.addEventListener('pointerdown', this.onOutside, true);
    const place = () =>
      void computePosition(ask.anchor, this.element, {
        placement: 'bottom-start',
        strategy: 'fixed',
        middleware: [offset(4), flip(), shift({ padding: 8, crossAxis: true })],
      }).then(({ x, y }) => {
        this.element.style.left = `${x}px`;
        this.element.style.top = `${y}px`;
      });
    // The anchor moves with a scroll, a resize, or the phone's keyboard going away.
    this.stopPlacing = autoUpdate(ask.anchor, this.element, place);
    this.element.querySelector<HTMLElement>('.pm-due-choice')?.focus({ preventScroll: true });
  }

  close(refocus = true): void {
    const ask = this.ask;
    if (!ask) return;
    this.ask = null;
    this.stopPlacing?.();
    this.stopPlacing = null;
    this.doc.removeEventListener('pointerdown', this.onOutside, true);
    this.element.remove();
    if (refocus) ask.refocus();
    ask.closed?.();
  }

  private pick(due: string | null): void {
    const ask = this.ask;
    if (!ask) return;
    this.close();
    ask.pick(due);
  }

  private render(ask: DuePickerAsk): void {
    const choices = dueChoices(ask.today).map((choice) => {
      const button = this.button({
        className: 'pm-due-choice',
        event: 'due.choice',
        run: () => this.pick(choice.date),
      });
      button.append(choice.title, this.span('pm-due-detail', choice.detail));
      if (choice.date === ask.due) button.setAttribute('aria-current', 'true');
      return button;
    });
    this.renderMonth(ask);
    this.element.replaceChildren(...choices, this.rule(), this.month);
    if (ask.due !== null) {
      const remove = this.button({
        className: 'pm-due-choice pm-due-remove',
        event: 'due.remove',
        run: () => this.pick(null),
      });
      remove.textContent = 'Remove Date';
      this.element.append(this.rule(), remove);
    }
  }

  private renderMonth(ask: DuePickerAsk): void {
    const { year, month } = this.day;
    const title = this.span('pm-due-month-title', monthTitle(year, month));
    title.id = `${this.id}-month`;
    title.setAttribute('aria-live', 'polite');
    const step = (spec: {
      readonly label: string;
      readonly icon: 'chevL' | 'chevR';
      readonly event: string;
      readonly months: -1 | 1;
    }) => {
      const { label, icon, event, months } = spec;
      const run = () => {
        this.show(addMonths(this.day, months));
        this.element.querySelector<HTMLElement>(`[data-event="${event}"]`)?.focus();
      };
      const button = this.button({ className: 'pm-due-step', event, run });
      button.setAttribute('aria-label', label);
      button.append(lineIcon(this.doc, icon, 14));
      return button;
    };
    const head = this.doc.createElement('div');
    head.className = 'pm-due-month-head';
    head.append(
      title,
      step({ label: 'Previous Month', icon: 'chevL', event: 'due.previous-month', months: -1 }),
      step({ label: 'Next Month', icon: 'chevR', event: 'due.next-month', months: 1 }),
    );

    const grid = this.doc.createElement('table');
    grid.className = 'pm-due-grid';
    grid.setAttribute('role', 'grid');
    grid.setAttribute('aria-labelledby', title.id);
    const heads = grid.createTHead().insertRow();
    for (const name of DAY_HEADS) {
      const cell = this.doc.createElement('th');
      cell.scope = 'col';
      cell.textContent = name;
      heads.append(cell);
    }
    const body = grid.createTBody();
    for (const week of monthGrid(year, month)) {
      const row = body.insertRow();
      for (const date of week) {
        const iso = date.toString();
        const button = this.button({
          className: 'pm-due-day',
          event: 'due.day',
          run: () => this.pick(iso),
        });
        button.textContent = String(date.day);
        button.dataset['date'] = iso;
        button.tabIndex = iso === this.day.toString() ? 0 : -1;
        button.setAttribute('aria-label', longDate(date));
        button.setAttribute('aria-pressed', String(iso === ask.due));
        if (date.month !== month) button.dataset['outside'] = '';
        if (iso === ask.today.toString()) button.setAttribute('aria-current', 'date');
        const cell = row.insertCell();
        cell.setAttribute('role', 'gridcell');
        cell.append(button);
      }
    }
    this.month.replaceChildren(head, grid);
  }

  /** Moves the month's place to `day`, showing its month. */
  private show(day: PlainDate): void {
    if (!this.ask) return;
    this.day = day;
    this.renderMonth(this.ask);
  }

  private focusDay(): void {
    this.month.querySelector<HTMLElement>('.pm-due-day[tabindex="0"]')?.focus();
  }

  private button(spec: {
    readonly className: string;
    readonly event: string;
    readonly run: () => void;
  }): HTMLButtonElement {
    const button = this.doc.createElement('button');
    button.type = 'button';
    button.className = spec.className;
    button.dataset['ui'] = 'item';
    button.dataset['event'] = spec.event;
    button.addEventListener('click', spec.run);
    return button;
  }

  private span(className: string, text: string): HTMLSpanElement {
    const span = this.doc.createElement('span');
    span.className = className;
    span.textContent = text;
    return span;
  }

  private rule(): HTMLElement {
    const rule = this.doc.createElement('div');
    rule.className = 'pm-due-rule';
    return rule;
  }

  private readonly onOutside = (event: PointerEvent) => {
    if (event.target instanceof Node && this.element.contains(event.target)) return;
    this.close(false);
  };

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    // Nothing behind it hears a key pressed in it: not the app's shortcuts, nor the note.
    event.stopPropagation();
    if (this.key(event)) event.preventDefault();
  };

  private key(event: KeyboardEvent): boolean {
    if (event.key === 'Escape') {
      this.close();
      return true;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return false;
    const at = this.doc.activeElement as HTMLElement | null;
    if (event.key === 'Tab') {
      const stops = [...this.element.querySelectorAll<HTMLElement>('button')].filter(
        (button) => button.tabIndex >= 0,
      );
      const next = stops.indexOf(at!) + (event.shiftKey ? -1 : 1);
      stops[(next + stops.length) % stops.length]?.focus();
      return true;
    }
    if (event.shiftKey) return false;
    if (at?.classList.contains('pm-due-day')) {
      const next = dayAfterKey(this.day, event.key);
      if (!next) return false;
      this.show(next);
      this.focusDay();
      return true;
    }
    const choices = [...this.element.querySelectorAll<HTMLElement>('.pm-due-choice')];
    const index = choices.indexOf(at!);
    if (index < 0) return false;
    const last = choices.length - 1;
    const beforeMonth = dueChoices(this.day).length - 1;
    switch (event.key) {
      case 'ArrowDown':
        if (index === beforeMonth) this.focusDay();
        else choices[index === last ? 0 : index + 1]!.focus();
        return true;
      case 'ArrowUp':
        if (index === beforeMonth + 1) this.focusDay();
        else choices[index === 0 ? last : index - 1]!.focus();
        return true;
      case 'Home':
        choices[0]!.focus();
        return true;
      case 'End':
        choices[last]!.focus();
        return true;
      default:
        return false;
    }
  }
}
