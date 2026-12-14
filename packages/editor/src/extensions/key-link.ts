/**
 * Bare sequential key auto-links in prose (e.g. `PEN-342`), rendered as view-only ProseMirror
 * decorations so the underlying Markdown stays clean plain text.
 *
 * Uses `@penmoss/core/keys`'s `keyMentionRanges` — the exact same scanner used by `extractKeyRefs`
 * for Backlinks and Graph — and skips code blocks, raw markdown blocks, inline code, existing
 * links, and inline atom nodes (wikilinks, embeds, math, images, attachments).
 *
 * Plain click opens the target note (`here`), matching `[[wikilinks]]`; ⌘/Ctrl-click and middle
 * click open in a new tab (`tab`); ⌥/Alt-click opens in a new window (`window`).
 */
import { keyMentionRanges } from '@penmoss/core/keys';
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { changedNodes } from './changes';
import { openWhere, type LinkServices } from './wikilink';

const keyLinkKey = new PluginKey<DecorationSet>('penmossKeyLink');

const isProse = (node: PMNode) =>
  node.isTextblock && node.type.name !== 'codeBlock' && node.type.name !== 'rawMarkdown';

function decorateBlock(block: PMNode, pos: number, services: LinkServices): Decoration[] {
  if (!services.resolveKey) return [];
  // Blank out inline code, link marks, and inline atoms so character offsets match doc positions.
  let text = '';
  block.forEach((child) => {
    const skip =
      !child.isText ||
      child.marks.some((mark) => mark.type.name === 'code' || mark.type.name === 'link');
    if (!skip) text += child.text;
    else text += ' '.repeat(child.nodeSize);
  });
  const start = pos + 1;
  const out: Decoration[] = [];
  for (const mention of keyMentionRanges(text)) {
    const match = services.resolveKey(mention.key);
    if (!match) continue;
    out.push(
      Decoration.inline(start + mention.index, start + mention.index + mention.length, {
        class: match.conflict ? 'pm-key-link pm-key-link-conflict' : 'pm-key-link',
        'data-key': mention.key,
        'data-note-id': match.id,
        'data-event': 'editor.keylink.open',
        title: match.conflict
          ? `${mention.key} — Multiple notes share this key`
          : `${mention.key}: ${match.title}`,
      }),
    );
  }
  return out;
}

function decorateAll(doc: PMNode, services: LinkServices): DecorationSet {
  if (!services.resolveKey || (services.hasKeys && !services.hasKeys())) {
    return DecorationSet.empty;
  }
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (isProse(node)) decorations.push(...decorateBlock(node, pos, services));
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

function targetChip(event: MouseEvent): HTMLElement | null {
  const raw = event.target;
  if (!raw || typeof (raw as HTMLElement).closest !== 'function') return null;
  return (raw as HTMLElement).closest<HTMLElement>('.pm-key-link[data-note-id]');
}

export function keyLinkExtension(services?: LinkServices) {
  return Extension.create({
    name: 'keyLinkHighlight',

    addProseMirrorPlugins() {
      if (!services?.resolveKey) return [];
      const editor = this.editor;
      return [
        new Plugin<DecorationSet>({
          key: keyLinkKey,
          state: {
            init: (_config, state) => decorateAll(state.doc, services),
            apply: (tr, previous, _old, state) => {
              if (tr.getMeta(keyLinkKey) === true) return decorateAll(state.doc, services);
              if (!tr.docChanged) return previous;
              if (services.hasKeys && !services.hasKeys()) return DecorationSet.empty;
              let set = previous.map(tr.mapping, state.doc);
              for (const [pos, block] of changedNodes(
                state.doc,
                [tr],
                (node) => node.isTextblock,
              )) {
                const end = pos + block.nodeSize;
                set = set.remove(set.find(pos, end));
                if (isProse(block)) set = set.add(state.doc, decorateBlock(block, pos, services));
              }
              return set;
            },
          },
          view: (view) => {
            const unsubscribe = services.subscribe(() => {
              if (view.isDestroyed || editor.isDestroyed || editor.view !== view) return;
              view.dispatch(view.state.tr.setMeta(keyLinkKey, true).setMeta('addToHistory', false));
            });
            return { destroy: unsubscribe };
          },
          props: {
            decorations: (state) => keyLinkKey.getState(state),
            handleDOMEvents: {
              click: (_view, event) => {
                if (event.button !== 0 || event.defaultPrevented) return false;
                const chip = targetChip(event);
                if (!chip) return false;
                const sel = typeof window !== 'undefined' ? window.getSelection() : null;
                if (sel && !sel.isCollapsed) return false;
                const key = chip.getAttribute('data-key');
                const noteId =
                  (key ? services.resolveKey?.(key)?.id : null) ??
                  chip.getAttribute('data-note-id');
                if (!noteId) return false;
                event.preventDefault();
                services.open(noteId, null, openWhere(event));
                return true;
              },
              auxclick: (_view, event) => {
                if (event.button !== 1 || event.defaultPrevented) return false;
                const chip = targetChip(event);
                if (!chip) return false;
                const key = chip.getAttribute('data-key');
                const noteId =
                  (key ? services.resolveKey?.(key)?.id : null) ??
                  chip.getAttribute('data-note-id');
                if (!noteId) return false;
                event.preventDefault();
                services.open(noteId, null, 'tab');
                return true;
              },
            },
          },
        }),
      ];
    },
  });
}
