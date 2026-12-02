// The markdown codec (T3, A9): the schema it builds, parse and serialise, frontmatter, and the
// codec's context. The editor and some app code reach it through `import('@penmoss/core')`; the
// apps' first chunk holds it anyway (note fields and the describer import it statically).
// Everything else in core comes from its own subpath
// (`@penmoss/core/ids`, `/links`, `/periodic`, `/fuzzy`, `/wikilinks` and the rest), and
// `/schema` is the schema alone, for code that must not load the codec.
export {
  describeSchema,
  markSpecs,
  nodeSpecs,
  schema,
  type MarkName,
  type NodeName,
} from './schema';
export {
  KNOWN_FRONTMATTER_KEYS,
  createFrontmatter,
  frontmatterKeys,
  parseFrontmatter,
  readNoteMeta,
  readFrontmatterProperties,
  serializeFrontmatter,
  setFrontmatterFields,
  type Frontmatter,
  type NoteMeta,
} from './frontmatter';
export { unresolvedLinks, type CodecContext, type LinkResolver } from './markdown/context';
export {
  parseMarkdown,
  parseMarkdownWithLines,
  type BlockLines,
  type LinedNote,
  type LineSpan,
  type ParsedNote,
} from './markdown/parse';
export { serializeMarkdown, type NoteContent } from './markdown/serialize';
