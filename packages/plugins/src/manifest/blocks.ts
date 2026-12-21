import { BLOCK_SOURCE, checkInsertCommand, ITEM_ID, type Checker } from './checker';
import { BLOCK_PICTURES, type BlockManifest, type BlockPicture } from './types';

export function parseBlocks(
  check: Checker,
  root: Record<string, unknown>,
  pluginId: string | undefined,
): BlockManifest[] {
  const blocks: BlockManifest[] = [];
  check.array(root, 'blocks').forEach((value, i) => {
    const field = `blocks[${i}]`;
    const block = check.object(value, field);
    if (!block) return;
    const blockId = check.string(block, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as excalidraw',
    });
    const blockName = check.title(block, 'name', field);
    const source = check.string(block, 'source', field, {
      max: 10,
      pattern: BLOCK_SOURCE,
      patternText: 'must be the source file’s extension, such as excalidraw',
    });
    const picture = block['picture'];
    if (!(BLOCK_PICTURES as readonly unknown[]).includes(picture)) {
      check.fail(`${field}.picture`, `must be one of ${BLOCK_PICTURES.join(', ')}`);
    }
    if (source && (BLOCK_PICTURES as readonly string[]).includes(source)) {
      check.fail(`${field}.source`, 'must not be a picture type');
    }
    const editor = check.file(block, 'editor', field);
    let insert: BlockManifest['insert'] | undefined;
    const spec = check.object(block['insert'], `${field}.insert`);
    if (spec) {
      const title = check.title(spec, 'title', `${field}.insert`, 60);
      const command = checkInsertCommand(check, spec, `${field}.insert`, pluginId);
      const keywords = check.strings(spec['keywords'], `${field}.insert.keywords`);
      if (title)
        insert = {
          title,
          ...(command ? { command } : {}),
          ...(keywords ? { keywords } : {}),
        };
    }
    const blockGuide = check.file(block, 'agentGuide', field, true);
    const blockView = check.file(block, 'agentView', field, true);
    if (blockView && !/\.html?$/i.test(blockView)) {
      check.fail(`${field}.agentView`, 'must be an .html file');
    }
    if (
      blockId &&
      blockName &&
      source &&
      editor &&
      insert &&
      (BLOCK_PICTURES as readonly unknown[]).includes(picture)
    ) {
      blocks.push({
        id: blockId,
        name: blockName,
        source,
        picture: picture as BlockPicture,
        editor,
        insert,
        ...(blockGuide ? { agentGuide: blockGuide } : {}),
        ...(blockView ? { agentView: blockView } : {}),
      });
    }
  });
  return blocks;
}
