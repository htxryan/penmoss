/** What a plug-in block type's tools do (PEN-296 T5): blocks in a note, read and changed. */
import type { BlockPicture } from '../blocks';
import type { LocalNotebook } from '../notebook';
import type { BlockTool } from '../tools/blocks';
import type { Handler } from './shared';

/** The handler of one block type's tool. */
export function blockHandler(tool: BlockTool): Handler {
  const spec = tool.blockSpec;
  const ext = spec.source;
  /** Its picture, drawn here when the host can; null links the placeholder. */
  const draw = async (text: string): Promise<BlockPicture | null> => {
    try {
      return (await spec.render?.(text)) ?? null;
    } catch {
      return null;
    }
  };
  const shown = (block: { source: string; picture: string; drawn: boolean }) => ({
    block: block.source,
    picture: block.picture,
    drawn: block.drawn,
  });
  switch (tool.action) {
    case 'read':
      return async (notebook: LocalNotebook, args) => {
        const id = args['id'] as string;
        const wanted = args['block'] as string | undefined;
        if (wanted === undefined) {
          const blocks = notebook.blocksIn(id, ext).map(shown);
          return {
            data: { id, blocks },
            ...(blocks.length === 0 ? { text: [`The note has no ${spec.name} blocks.`] } : {}),
          };
        }
        const { block, text } = await notebook.readBlock(id, ext, wanted);
        return { data: { id, ...shown(block), source: text } };
      };
    case 'create':
      return async (notebook, args) => {
        const id = args['id'] as string;
        const text = args['text'] as string;
        const made = await notebook.createBlock({
          id,
          ext,
          name: spec.name,
          text,
          picture: await draw(text),
          ...(args['heading'] !== undefined ? { heading: args['heading'] as string } : {}),
        });
        // The source is for a view in the agent's chat (MCP Apps); the agent wrote it, so the words
        // it reads leave it out.
        return {
          data: { id, ...shown(made.block), baseVersion: made.baseVersion, source: text },
          text: [JSON.stringify({ id, ...shown(made.block), baseVersion: made.baseVersion })],
        };
      };
    case 'update':
      return async (notebook, args) => {
        const id = args['id'] as string;
        const text = args['text'] as string;
        const done = await notebook.updateBlock({
          id,
          ext,
          source: args['block'] as string,
          text,
          picture: await draw(text),
        });
        const said = {
          id,
          ...shown(done.block),
          ...(done.same ? { changed: false } : {}),
          baseVersion: done.baseVersion,
        };
        return { data: { ...said, source: text }, text: [JSON.stringify(said)] };
      };
    case 'code':
      return async (notebook, args) => {
        const code = tool.codeTool!;
        const id = args['id'] as string;
        const { block, text } = await notebook.readBlock(id, ext, args['block'] as string);
        const rest = { ...args };
        delete rest['id'];
        delete rest['block'];
        const answer = await code.run({ source: text, args: rest });
        if ('error' in answer)
          return { error: `${code.name} stopped: ${answer.error}`, result: 'failed' };
        if (!code.writes || answer.change === undefined || answer.change === text) {
          return {
            data: { id, block: block.source, result: answer.text, source: text },
            text: [answer.text],
          };
        }
        const done = await notebook.updateBlock({
          id,
          ext,
          source: block.source,
          text: answer.change,
          picture: await draw(answer.change),
        });
        return {
          data: {
            id,
            result: answer.text,
            ...shown(done.block),
            baseVersion: done.baseVersion,
            source: answer.change,
          },
          text: [answer.text],
        };
      };
  }
}
