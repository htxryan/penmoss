/**
 * Bases in notes (PEN-375): `![[Name.base]]`, `![[Name.base#View]]` and a ```` ```base ```` block
 * show the base's view where they are, read-only. Its view tabs choose what shows here (the note
 * keeps what it says); a row opens its note; the title opens the base. The rows follow the notes
 * while the embed is on screen. The host works the embed out (`BaseEmbedServices.embed`) from its
 * records, `this` being the note the embed is in: the Mac's and the web's page, and Android's engine.
 */
import type { BaseEmbed, BaseEmbedRow } from '@penmoss/core/bases';
import type { ImageServices } from './image';
import { openWhere, type OpenWhere } from './wikilink';

/** What the embed asks the host for: a base by name (a file embed) or a block's YAML. */
export type BaseEmbedAsk =
  | { readonly target: string; readonly view: string | null }
  | { readonly yaml: string; readonly view: string | null };

export type ShownBaseEmbed = Extract<BaseEmbed, { kind: 'ok' }>;

/** A plugin's layout drawn in an embed: given each new state, and disposed when it goes. */
export interface BaseLayoutMount {
  update(embed: ShownBaseEmbed): void;
  dispose(): void;
}

export interface BaseEmbedServices {
  /** The embed, worked out from the host's records; `this` is the note being edited. */
  embed(ask: BaseEmbedAsk): Promise<BaseEmbed>;
  /** Calls back when what an embed may show changed (a note, a base, the schema); gives back off. */
  subscribe(onChange: () => void): () => void;
  /** Opens the base, at the view shown here (its id; `''` for the base's own first). */
  openBase(baseId: string, viewId: string, where: OpenWhere): void;
  openNote(noteId: string, where: OpenWhere): void;
  /** An option colour's hex, as the app's chips draw it. */
  optionHex(colour: string | null): string;
  /** Draws a plugin's layout in `into` (its frame), when the host can; null when it can't. */
  mountLayout?(into: HTMLElement, embed: ShownBaseEmbed): BaseLayoutMount | null;
}

/** Whether an embed's target is a base: `Name.base`, with a folder or not. */
export const isBaseEmbedTarget = (target: string | null | undefined): boolean =>
  typeof target === 'string' && /\.base$/i.test(target.trim());

/** How long after a change before drawing again (typing in a note the base shows). */
const REDRAW_MS = 300;

/**
 * An embedded base, drawn into `element`: a head (the base's name, which opens it, and its facts),
 * view tabs when it has more than one, and the view. Shared by `![[X.base]]` and the code block.
 */
export class BaseEmbedPanel {
  readonly element: HTMLElement;
  private readonly head: HTMLElement;
  private readonly title: HTMLAnchorElement;
  private readonly stats: HTMLElement;
  private readonly tabs: HTMLElement;
  private readonly body: HTMLElement;
  private readonly foot: HTMLElement;
  private readonly off: () => void;
  private observer: IntersectionObserver | null = null;
  private visible: boolean;
  private stale = false;
  /** The view a tab chose here; the embed's own (`#View`) until one is chosen. */
  private chosen: string | null = null;
  private ticket = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private layout: BaseLayoutMount | null = null;
  private layoutKey = '';
  private pictures: string[] = [];
  private last: BaseEmbed | null = null;
  private destroyed = false;

  constructor(
    private readonly doc: Document,
    private readonly services: BaseEmbedServices,
    private ask: BaseEmbedAsk,
    private readonly images?: ImageServices,
  ) {
    this.element = doc.createElement('div');
    this.element.className = 'pm-bembed';
    this.element.contentEditable = 'false';
    this.element.dataset['testid'] = 'base-embed';
    this.head = doc.createElement('div');
    this.head.className = 'pm-embed-head pm-bembed-head';
    const mark = doc.createElement('span');
    mark.className = 'pm-embed-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '▦';
    this.title = doc.createElement('a');
    this.title.className = 'pm-embed-title';
    this.title.dataset['event'] = 'editor.base-embed.open';
    this.title.addEventListener('click', (event) => {
      event.preventDefault();
      this.openBase(openWhere(event));
    });
    this.stats = doc.createElement('span');
    this.stats.className = 'pm-bembed-stats';
    this.head.append(mark, this.title, this.stats);
    this.tabs = doc.createElement('div');
    this.tabs.className = 'pm-bembed-tabs';
    this.tabs.setAttribute('role', 'tablist');
    this.body = doc.createElement('div');
    this.body.className = 'pm-bembed-body';
    this.body.addEventListener('click', (event) => this.onBodyClick(event));
    this.foot = doc.createElement('div');
    this.foot.className = 'pm-bembed-foot';
    this.element.append(this.head, this.tabs, this.body, this.foot);
    this.off = services.subscribe(() => this.changed());
    const Observer = doc.defaultView?.IntersectionObserver;
    this.visible = !Observer;
    if (Observer) {
      this.observer = new Observer(
        (entries) => {
          const entry = entries.at(-1);
          if (!entry) return;
          this.visible = entry.isIntersecting;
          if (this.visible && this.stale) this.schedule();
        },
        { rootMargin: '300px 0px' },
      );
      this.observer.observe(this.element);
    }
    void this.draw();
  }

  /** The embed now asks for something else (its text was edited). */
  setAsk(ask: BaseEmbedAsk): void {
    const same =
      ('target' in ask && 'target' in this.ask && ask.target === this.ask.target) ||
      ('yaml' in ask && 'yaml' in this.ask && ask.yaml === this.ask.yaml);
    if (same && ask.view === this.ask.view) return;
    if (ask.view !== this.ask.view) this.chosen = null;
    this.ask = ask;
    this.schedule();
  }

  destroy(): void {
    this.destroyed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.off();
    this.observer?.disconnect();
    this.layout?.dispose();
    this.releasePictures();
  }

  private changed(): void {
    if (!this.visible) {
      this.stale = true;
      return;
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.destroyed) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.draw();
    }, REDRAW_MS);
  }

  private async draw(): Promise<void> {
    const ticket = ++this.ticket;
    this.stale = false;
    let embed: BaseEmbed;
    try {
      embed = await this.services.embed({ ...this.ask, view: this.chosen ?? this.ask.view });
    } catch (error) {
      embed = {
        kind: 'invalid',
        problems: [String(error instanceof Error ? error.message : error)],
      };
    }
    if (this.destroyed || ticket !== this.ticket) return;
    this.last = embed;
    this.show(embed);
  }

  private openBase(where: OpenWhere): void {
    const embed = this.last;
    if (embed?.kind === 'ok' && embed.baseId)
      this.services.openBase(embed.baseId, embed.view.id, where);
    else if (embed?.kind === 'no-view' && embed.baseId)
      this.services.openBase(embed.baseId, '', where);
  }

  private show(embed: BaseEmbed): void {
    const doc = this.doc;
    this.element.dataset['state'] = embed.kind;
    this.foot.replaceChildren();
    this.tabs.replaceChildren();
    const fromFile = 'target' in this.ask;
    const name = fromFile
      ? (this.ask as { target: string }).target.replace(/\.base$/i, '')
      : 'Base';
    if (embed.kind !== 'ok') {
      this.dropLayout();
      this.releasePictures();
      this.title.textContent =
        embed.kind === 'missing' ? name : 'title' in embed ? embed.title : name;
      this.linkTitle(embed.kind === 'no-view' && embed.baseId !== null);
      this.stats.textContent = '';
      const notice = doc.createElement('p');
      notice.className = 'pm-embed-notice';
      notice.textContent =
        embed.kind === 'missing'
          ? `No base called “${name}” in this notebook.`
          : embed.kind === 'no-view'
            ? `“${embed.title}” has no view called “${embed.view}”.`
            : `This base can’t be read: ${embed.problems[0] ?? 'it has no views.'}`;
      this.body.replaceChildren(notice);
      return;
    }
    this.title.textContent = embed.title;
    this.linkTitle(embed.baseId !== null);
    this.element.dataset['view'] = embed.view.type;
    this.stats.textContent = embed.stats;
    if (embed.views.length > 1) this.drawTabs(embed);
    if (embed.layout) {
      this.releasePictures();
      this.drawLayout(embed);
    } else {
      this.dropLayout();
      this.releasePictures();
      this.body.replaceChildren(this.drawView(embed));
      this.loadPictures();
    }
    if (embed.total > embed.rows.length) {
      const more = doc.createElement('span');
      more.textContent = `Showing ${embed.rows.length} of ${embed.total}`;
      this.foot.append(more);
      if (embed.baseId) {
        const open = doc.createElement('a');
        open.className = 'pm-bembed-more';
        open.href = '#';
        open.textContent = 'Open Base';
        open.dataset['event'] = 'editor.base-embed.open';
        open.addEventListener('click', (event) => {
          event.preventDefault();
          this.openBase(openWhere(event));
        });
        this.foot.append(' · ', open);
      }
    }
  }

  private linkTitle(link: boolean): void {
    if (link) this.title.href = '#';
    else this.title.removeAttribute('href');
  }

  private drawTabs(embed: ShownBaseEmbed): void {
    for (const view of embed.views) {
      const tab = this.doc.createElement('button');
      tab.type = 'button';
      tab.className = 'pm-bembed-tab';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(view.id === embed.view.id));
      tab.dataset['event'] = 'editor.base-embed.view';
      tab.textContent = view.name;
      tab.addEventListener('mousedown', (event) => event.preventDefault());
      tab.addEventListener('click', () => {
        if (view.id === embed.view.id) return;
        this.chosen = view.name;
        void this.draw();
      });
      this.tabs.append(tab);
    }
  }

  private drawLayout(embed: ShownBaseEmbed): void {
    const key = `${embed.baseId ?? ''}\u0000${embed.view.id}\u0000${embed.view.type}`;
    if (this.layout && key === this.layoutKey) {
      this.layout.update(embed);
      return;
    }
    this.dropLayout();
    const box = this.doc.createElement('div');
    box.className = 'pm-bembed-layout';
    const height = Number(embed.view.settings['mapHeight'] ?? embed.view.settings['height']);
    box.style.height = `${Number.isFinite(height) && height >= 120 ? Math.min(height, 900) : 400}px`;
    this.body.replaceChildren(box);
    this.layout = this.services.mountLayout?.(box, embed) ?? null;
    this.layoutKey = key;
    if (!this.layout) {
      const notice = this.doc.createElement('p');
      notice.className = 'pm-embed-notice';
      notice.textContent = 'This layout shows in the base. Open Base to see it.';
      this.body.replaceChildren(notice);
    }
  }

  private dropLayout(): void {
    this.layout?.dispose();
    this.layout = null;
    this.layoutKey = '';
  }

  /** The view as Penmoss's own layouts draw it, simplified for a note. */
  private drawView(embed: ShownBaseEmbed): HTMLElement {
    const doc = this.doc;
    if (embed.rows.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'pm-embed-notice';
      empty.textContent = 'No notes match this view’s filter.';
      return empty;
    }
    const byId = new Map(embed.rows.map((row) => [row.id, row]));
    const sections =
      embed.groups?.map((group) => ({
        label: group.label,
        rows: group.rows.map((id) => byId.get(id)).filter((row): row is BaseEmbedRow => !!row),
      })) ?? null;
    switch (embed.view.type) {
      case 'kanban':
        return this.board(embed, sections ?? [{ label: '', rows: embed.rows }]);
      case 'cards':
        return this.grouped(sections, embed.rows, (rows) => this.cards(embed, rows));
      case 'list':
        return this.grouped(sections, embed.rows, (rows) => this.list(embed, rows));
      default:
        return this.grouped(sections, embed.rows, (rows) => this.table(embed, rows));
    }
  }

  private grouped(
    sections: { label: string; rows: BaseEmbedRow[] }[] | null,
    rows: readonly BaseEmbedRow[],
    draw: (rows: readonly BaseEmbedRow[]) => HTMLElement,
  ): HTMLElement {
    if (!sections) return draw(rows);
    const box = this.doc.createElement('div');
    for (const section of sections) {
      if (section.rows.length === 0) continue;
      const head = this.doc.createElement('div');
      head.className = 'pm-bembed-group';
      head.textContent = section.label || 'None';
      box.append(head, draw(section.rows));
    }
    return box;
  }

  private noteLink(row: BaseEmbedRow): HTMLAnchorElement {
    const link = this.doc.createElement('a');
    link.className = 'pm-bembed-note';
    link.href = '#';
    link.dataset['noteId'] = row.id;
    link.dataset['event'] = 'editor.base-embed.row';
    link.textContent = row.title || 'Untitled';
    return link;
  }

  private value(row: BaseEmbedRow, column: string): HTMLElement {
    const doc = this.doc;
    const chips = row.chips?.[column];
    if (chips?.length) {
      const box = doc.createElement('span');
      box.className = 'pm-bembed-chips';
      for (const chip of chips) {
        const each = doc.createElement('span');
        each.className = 'pm-bembed-chip';
        each.style.setProperty('--opt', this.services.optionHex(chip.colour));
        each.textContent = chip.value;
        box.append(each);
      }
      return box;
    }
    const text = doc.createElement('span');
    text.textContent = row.cells[column] ?? '';
    return text;
  }

  private isTitle = (id: string) => id === 'file.name' || id === 'file.basename';

  private table(embed: ShownBaseEmbed, rows: readonly BaseEmbedRow[]): HTMLElement {
    const doc = this.doc;
    const wrap = doc.createElement('div');
    wrap.className = 'pm-bembed-scroll';
    const table = doc.createElement('table');
    table.className = 'pm-bembed-table';
    const head = doc.createElement('tr');
    for (const column of embed.columns) {
      const th = doc.createElement('th');
      th.textContent = column.label;
      head.append(th);
    }
    const thead = doc.createElement('thead');
    thead.append(head);
    const tbody = doc.createElement('tbody');
    for (const row of rows) {
      const tr = doc.createElement('tr');
      tr.dataset['testid'] = 'base-embed-row';
      embed.columns.forEach((column, index) => {
        const td = doc.createElement('td');
        td.append(
          this.isTitle(column.id) || (index === 0 && !embed.columns.some((c) => this.isTitle(c.id)))
            ? this.noteLink(row)
            : this.value(row, column.id),
        );
        tr.append(td);
      });
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    return wrap;
  }

  private rest(embed: ShownBaseEmbed): readonly { id: string; label: string }[] {
    return embed.columns.filter((column) => !this.isTitle(column.id));
  }

  private board(
    embed: ShownBaseEmbed,
    lanes: readonly { label: string; rows: readonly BaseEmbedRow[] }[],
  ): HTMLElement {
    const doc = this.doc;
    const board = doc.createElement('div');
    board.className = 'pm-bembed-board';
    for (const lane of lanes) {
      const column = doc.createElement('div');
      column.className = 'pm-bembed-lane';
      const head = doc.createElement('div');
      head.className = 'pm-bembed-group';
      head.textContent = `${lane.label || 'None'} · ${lane.rows.length}`;
      column.append(head);
      for (const row of lane.rows) column.append(this.card(embed, row, false));
      board.append(column);
    }
    return board;
  }

  private cards(embed: ShownBaseEmbed, rows: readonly BaseEmbedRow[]): HTMLElement {
    const grid = this.doc.createElement('div');
    grid.className = 'pm-bembed-cards';
    for (const row of rows) grid.append(this.card(embed, row, true));
    return grid;
  }

  private card(embed: ShownBaseEmbed, row: BaseEmbedRow, picture: boolean): HTMLElement {
    const doc = this.doc;
    const card = doc.createElement('div');
    card.className = 'pm-bembed-card';
    card.dataset['testid'] = 'base-embed-row';
    if (picture && row.picture) {
      const box = doc.createElement('div');
      box.className = 'pm-bembed-picture';
      if (row.picture.kind === 'colour') box.style.background = row.picture.colour;
      else box.dataset['src'] = row.picture.src;
      card.append(box);
    }
    card.append(this.noteLink(row));
    for (const column of this.rest(embed).slice(0, 3)) {
      if (!row.cells[column.id] && !row.chips?.[column.id]) continue;
      const line = this.value(row, column.id);
      line.classList.add('pm-bembed-meta');
      card.append(line);
    }
    return card;
  }

  private list(embed: ShownBaseEmbed, rows: readonly BaseEmbedRow[]): HTMLElement {
    const doc = this.doc;
    const markers = embed.view.settings['markers'];
    const list = doc.createElement(markers === 'number' ? 'ol' : 'ul');
    list.className = `pm-bembed-list${markers === 'none' ? ' pm-bembed-list-none' : ''}`;
    const separator =
      typeof embed.view.settings['separator'] === 'string'
        ? embed.view.settings['separator']
        : ', ';
    const indent = embed.view.settings['indentProperties'] === true;
    for (const row of rows) {
      const item = doc.createElement('li');
      item.dataset['testid'] = 'base-embed-row';
      item.append(this.noteLink(row));
      const rest = this.rest(embed).filter(
        (column) => row.cells[column.id] || row.chips?.[column.id],
      );
      if (indent && rest.length) {
        const props = doc.createElement('ul');
        props.className = 'pm-bembed-props';
        for (const column of rest) {
          const li = doc.createElement('li');
          li.append(`${column.label}: `, this.value(row, column.id));
          props.append(li);
        }
        item.append(props);
      } else if (rest.length) {
        const meta = doc.createElement('span');
        meta.className = 'pm-bembed-meta';
        rest.forEach((column, index) => {
          if (index > 0) meta.append(separator);
          meta.append(this.value(row, column.id));
        });
        item.append(' ', meta);
      }
      list.append(item);
    }
    return list;
  }

  private onBodyClick(event: MouseEvent): void {
    const link = (event.target as Element | null)?.closest?.('a[data-note-id]');
    if (!link || !this.body.contains(link)) return;
    event.preventDefault();
    this.services.openNote(link.getAttribute('data-note-id')!, openWhere(event));
  }

  /** Pictures from the notebook load through the editor's image services; web ones as they are. */
  private loadPictures(): void {
    for (const box of this.body.querySelectorAll<HTMLElement>('.pm-bembed-picture[data-src]')) {
      const src = box.dataset['src']!;
      const set = (url: string) => {
        const img = this.doc.createElement('img');
        img.alt = '';
        img.src = url;
        box.append(img);
      };
      if (/^https?:\/\//i.test(src)) {
        set(src);
        continue;
      }
      if (!this.images) continue;
      const controller = new AbortController();
      void this.images.resolve(src, controller.signal).then(
        (url) => {
          if (!url || this.destroyed || !box.isConnected) {
            if (url) this.images?.release?.(src);
            return;
          }
          this.pictures.push(src);
          set(url);
        },
        () => undefined,
      );
    }
  }

  private releasePictures(): void {
    for (const src of this.pictures) this.images?.release?.(src);
    this.pictures = [];
  }
}
