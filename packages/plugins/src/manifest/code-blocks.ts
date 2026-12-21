import { checkInsertCommand, CODE_LANGUAGE, type Checker } from './checker';
import type { CodeBlockManifest } from './types';

export function parseCodeBlocks(
  check: Checker,
  root: Record<string, unknown>,
  pluginId: string | undefined,
): CodeBlockManifest[] {
  const codeBlocks: CodeBlockManifest[] = [];
  check.array(root, 'codeBlocks').forEach((value, i) => {
    const field = `codeBlocks[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const language = check.string(record, 'language', field, {
      max: 30,
      pattern: CODE_LANGUAGE,
      patternText: 'must be a fence’s language in lower case, such as mermaid',
    });
    const title = check.title(record, 'title', field, 40);
    let insert: CodeBlockManifest['insert'];
    if (record['insert'] !== undefined) {
      const at = `${field}.insert`;
      const each = check.object(record['insert'], at);
      const insertTitle = each ? check.title(each, 'title', at, 40) : undefined;
      const command = each ? checkInsertCommand(check, each, at, pluginId) : undefined;
      const keywords = each ? check.strings(each['keywords'], `${at}.keywords`) : undefined;
      if (insertTitle) {
        insert = {
          title: insertTitle,
          ...(command ? { command } : {}),
          ...(keywords ? { keywords } : {}),
        };
      }
    }
    if (language && title) codeBlocks.push({ language, title, ...(insert ? { insert } : {}) });
  });
  check.unique(
    codeBlocks.map((b) => b.language),
    'codeBlocks',
    'language',
  );
  return codeBlocks;
}
