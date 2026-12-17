/**
 * Bases in notes on the Mac and the web (PEN-375): what `![[Name.base]]` and a ```` ```base ````
 * block show, worked out from this device's records as a base's page does, `this` being the note
 * they are in. A file embed's base is opened while an embed shows it, so its edits show too.
 */
import {
  type BaseDefinition,
  type BaseEmbed,
  baseEmbed,
  embeddedDefinition,
  findEmbeddedBase,
} from '@penmoss/core/bases';
import { displayTitle } from '@penmoss/core/titles';
import { folderPath } from '@penmoss/core/workspace';
import type {
  BaseEmbedAsk,
  BaseEmbedServices,
  BaseLayoutMount,
  OpenWhere,
  ShownBaseEmbed,
} from '@penmoss/editor';
import { readBase } from '@penmoss/model/base';
import { readTitle } from '@penmoss/model/note';
import { createRoot } from 'react-dom/client';
import type { NoteDirectory } from '../notes/directory';
import { optionHex } from '../notes/options';
import type { OpenNote } from '../notes/open-note';
import type { Notes } from '../notes/service';
import { plugins } from '../plugins/service';
import { SourceContext } from '../sources/hooks';
import type { Source } from '../sources/registry';
import type { Workspace } from '../workspace/service';
import { showBaseView } from './shown-views';
import { PluginLayoutView } from './PluginLayoutView';
import { baseFiles } from './query';

export interface BaseEmbedDeps {
  readonly noteId: string;
  readonly notes: Notes;
  readonly workspace: Workspace;
  readonly links: NoteDirectory;
  readonly source: Source | null;
}

export class WebBaseEmbeds implements BaseEmbedServices {
  private readonly listeners = new Set<() => void>();
  private readonly open = new Map<string, OpenNote>();
  private offs: (() => void)[] = [];

  constructor(private readonly deps: BaseEmbedDeps) {}

  async embed(ask: BaseEmbedAsk): Promise<BaseEmbed> {
    const { notes, workspace, noteId } = this.deps;
    const snapshot = workspace.getState().snapshot;
    let base: BaseDefinition;
    let baseId: string | null = null;
    let title = 'Base';
    if ('target' in ask) {
      const folderOf = new Map(snapshot.notes.map((note) => [note.id, note.folderId] as const));
      const bases = notes
        .list()
        .filter((entry) => entry.kind === 'base')
        .map((entry) => {
          const folderId = folderOf.get(entry.id);
          return {
            id: entry.id,
            title: displayTitle(entry.title),
            folder: folderId ? (folderPath(snapshot.folders, folderId) ?? '') : '',
          };
        });
      const found = findEmbeddedBase(ask.target, bases);
      if (!found) return { kind: 'missing', target: ask.target };
      const doc = await this.load(found.id);
      base = readBase(doc.replica.doc);
      baseId = found.id;
      title = displayTitle(readTitle(doc.replica.doc)) || found.title;
    } else {
      const parsed = embeddedDefinition(ask.yaml);
      if (!parsed.base) return { kind: 'invalid', problems: parsed.problems };
      base = parsed.base;
    }
    const files = baseFiles(notes, snapshot, workspace.doc);
    const schema = snapshot.propertySchema ?? {};
    const options: Record<string, readonly string[]> = {};
    for (const [name, entry] of Object.entries(schema)) {
      if (entry.type === 'select' || entry.type === 'multiselect') {
        Object.defineProperty(options, name, {
          value: (entry.options ?? []).map((option) => option.value),
          enumerable: true,
        });
      }
    }
    const registry = plugins.registryFor(this.deps.source?.id ?? null);
    const layouts = new Map<string, { options: readonly { key: string; type: string }[] }>();
    for (const [type, entry] of registry.baseViews()) {
      if (entry.on) layouts.set(type, { options: entry.view.options });
    }
    return baseEmbed({
      base,
      baseId,
      title,
      view: ask.view,
      files,
      self: files.find((file) => file.id === noteId) ?? null,
      schema,
      options,
      titleOf: (id) => this.deps.links.title(id) ?? 'Untitled',
      layouts,
    });
  }

  subscribe(onChange: () => void): () => void {
    if (this.listeners.size === 0) {
      const fire = () => this.fire();
      this.offs = [
        this.deps.notes.subscribe(fire),
        this.deps.workspace.subscribe(fire),
        plugins.subscribe(fire),
      ];
    }
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
      if (this.listeners.size > 0) return;
      for (const off of this.offs) off();
      this.offs = [];
      // No embed shows a base now: their documents close.
      for (const note of this.open.values()) note.close();
      this.open.clear();
    };
  }

  openBase(baseId: string, viewId: string, where: OpenWhere): void {
    showBaseView(baseId, viewId);
    this.deps.links.open(baseId, null, where);
  }

  openNote(noteId: string, where: OpenWhere): void {
    this.deps.links.open(noteId, null, where);
  }

  optionHex(colour: string | null): string {
    return optionHex((colour ?? undefined) as Parameters<typeof optionHex>[0]);
  }

  mountLayout(into: HTMLElement, embed: ShownBaseEmbed): BaseLayoutMount | null {
    const entry = plugins
      .registryFor(this.deps.source?.id ?? null)
      .baseViews()
      .get(embed.view.type);
    if (!entry?.on || !embed.layout) return null;
    const root = createRoot(into);
    const draw = (shown: ShownBaseEmbed) =>
      root.render(
        <SourceContext.Provider value={this.deps.source}>
          <PluginLayoutView
            plugin={entry.plugin}
            layout={entry.view}
            state={shown.layout!}
            onOpenNote={(id, where) => this.openNote(id, where)}
          />
        </SourceContext.Provider>,
      );
    draw(embed);
    return {
      update: (next) => {
        if (next.layout) draw(next);
      },
      // Not while React is drawing: the embed may go in the middle of an editor update.
      dispose: () => queueMicrotask(() => root.unmount()),
    };
  }

  private fire(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private async load(id: string): Promise<OpenNote> {
    let note = this.open.get(id);
    if (!note) {
      note = this.deps.notes.openNote(id);
      this.open.set(id, note);
      // The base's own edits (a filter, a view) show in its embeds.
      note.replica.doc.on('update', () => this.fire());
    }
    await note.ready;
    return note;
  }
}
