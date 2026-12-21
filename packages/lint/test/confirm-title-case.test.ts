import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import { confirmTitleCase } from '../src/confirm-title-case.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run('confirm-title-case', confirmTitleCase, {
  valid: [
    {
      filename: 'apps/web/src/notes/DeleteNote.tsx',
      code: `<ConfirmBlock title="Delete for Good?"><button>Cancel</button><button>Delete for Good</button></ConfirmBlock>;`,
    },
    {
      filename: 'apps/web/src/privacy/Privacy.tsx',
      code: `<ConfirmDialog title={copy('forget.title')}><button>{copy('confirm.cancel.button')}</button></ConfirmDialog>;`,
    },
    {
      filename: 'apps/web/src/workspace/Import.tsx',
      code: `<ConfirmDialog title={<>Import “<span data-user-text="">{name}</span>”?</>}><button>Import</button></ConfirmDialog>;`,
    },
    {
      filename: 'apps/web/src/shell/ConfirmBlock.tsx',
      code: `<div role="alertdialog">allowed in ConfirmBlock</div>;`,
    },
    {
      filename: 'apps/web/src/shell/BatchDialog.tsx',
      code: `<BatchDialog title={props.title}><button>Cancel</button></BatchDialog>;`,
    },
    {
      filename: 'apps/web/src/tags/TagNotesDialog.tsx',
      code: `<ConfirmDialog title={tagNotesTitle(target)}><button>Cancel</button><button>{adding ? TAG_NOTES_COPY.addAction : TAG_NOTES_COPY.removeAction}</button></ConfirmDialog>;`,
    },
    {
      filename: 'apps/desktop/src/updates.ts',
      code: `dialog.showMessageBox(win, { message: 'Update Ready to Install', buttons: ['Install Now', 'Later'] });`,
    },
  ],
  invalid: [
    {
      filename: 'apps/web/src/notes/DeleteNote.tsx',
      code: `<ConfirmBlock title="Delete for good?"><button>Cancel</button></ConfirmBlock>;`,
      errors: [{ messageId: 'titleCase' }],
    },
    {
      filename: 'apps/web/src/notes/DeleteNote.tsx',
      code: `<ConfirmBlock title="Delete Note?"><button>Delete it now</button></ConfirmBlock>;`,
      errors: [{ messageId: 'titleCase' }],
    },
    {
      filename: 'apps/web/src/notes/DeleteNote.tsx',
      code: `<ConfirmDialog title={dynamicTitle}><button>Cancel</button></ConfirmDialog>;`,
      errors: [{ messageId: 'unreadTitle' }],
    },
    {
      filename: 'apps/web/src/notes/DeleteNote.tsx',
      code: `<div role="alertdialog">Hand-made</div>;`,
      errors: [{ messageId: 'looseAlertDialog' }],
    },
    {
      filename: 'apps/desktop/src/updates.ts',
      code: `dialog.showMessageBox(win, { message: 'Update ready to install', buttons: ['Install now', 'Later'] });`,
      errors: [{ messageId: 'titleCase' }, { messageId: 'titleCase' }],
    },
  ],
});
