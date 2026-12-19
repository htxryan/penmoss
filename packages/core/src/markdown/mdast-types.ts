import type { BlockContent, Node, Parent, PhrasingContent } from 'mdast';

/** The parts of a `[[target#heading|alias]]` reference, as written. */
export interface WikiReference {
  target: string;
  heading: string | null;
  alias: string | null;
}

/** `[[Title]]`, `[[Title#Heading]]`, `[[Title|alias]]`. */
export interface WikiLink extends Node, WikiReference {
  type: 'wikiLink';
}

/** `![[Title#Heading]]`. */
export interface WikiEmbed extends Node, WikiReference {
  type: 'wikiEmbed';
}

/** `==highlighted==`. */
export interface Highlight extends Parent {
  type: 'highlight';
  children: PhrasingContent[];
}

/** `%%hidden comment%%` in running text (PEN-366): its text as written. */
export interface HiddenComment extends Node {
  type: 'hiddenComment';
  value: string;
}

/** A `%%` … `%%` comment block (PEN-366). `closed` is false when no closing line was found. */
export interface CommentBlock extends Node {
  type: 'commentBlock';
  value: string;
  closed: boolean;
}

/** `^[inline footnote]` (PEN-362): its markdown as written. */
export interface InlineFootnote extends Node {
  type: 'inlineFootnote';
  value: string;
}

/** An Obsidian callout (`> [!type]± Title`), produced only when serialising. */
export interface Callout extends Parent {
  type: 'callout';
  calloutType: string;
  title: string;
  foldable: boolean;
  collapsed: boolean;
  children: BlockContent[];
}

declare module 'mdast' {
  interface PhrasingContentMap {
    wikiLink: WikiLink;
    wikiEmbed: WikiEmbed;
    highlight: Highlight;
    hiddenComment: HiddenComment;
    inlineFootnote: InlineFootnote;
  }
  interface BlockContentMap {
    callout: Callout;
    commentBlock: CommentBlock;
    // A footnote's definition sits among blocks wherever it is written (PEN-362).
    footnoteDefinition: FootnoteDefinition;
  }
  interface RootContentMap {
    wikiLink: WikiLink;
    wikiEmbed: WikiEmbed;
    highlight: Highlight;
    callout: Callout;
    hiddenComment: HiddenComment;
    inlineFootnote: InlineFootnote;
    commentBlock: CommentBlock;
  }
}

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    wikiLink: 'wikiLink';
    wikiEmbed: 'wikiEmbed';
    wikiLinkMarker: 'wikiLinkMarker';
    wikiLinkData: 'wikiLinkData';
    highlight: 'highlight';
    highlightSequence: 'highlightSequence';
    highlightSequenceTemporary: 'highlightSequenceTemporary';
    highlightText: 'highlightText';
    hiddenComment: 'hiddenComment';
    hiddenCommentMarker: 'hiddenCommentMarker';
    hiddenCommentData: 'hiddenCommentData';
    hiddenCommentLineEnding: 'hiddenCommentLineEnding';
    commentBlock: 'commentBlock';
    commentBlockFence: 'commentBlockFence';
    commentBlockFenceSequence: 'commentBlockFenceSequence';
    commentBlockLineEnding: 'commentBlockLineEnding';
    commentBlockValue: 'commentBlockValue';
    inlineFootnote: 'inlineFootnote';
    inlineFootnoteMarker: 'inlineFootnoteMarker';
    inlineFootnoteData: 'inlineFootnoteData';
    inlineFootnoteLineEnding: 'inlineFootnoteLineEnding';
  }
}

declare module 'mdast-util-to-markdown' {
  interface ConstructNameMap {
    highlight: 'highlight';
    wikiLink: 'wikiLink';
    callout: 'callout';
  }
}
