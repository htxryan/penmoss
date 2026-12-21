import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import { commandCoverage } from '../src/command-coverage.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const options = [{ commandIds: ['app.settings', 'note.new'] }];

tester.run('command-coverage', commandCoverage, {
  valid: [
    {
      code: `<button data-command="app.settings" onClick={() => commands.run('app.settings')}>Settings</button>;`,
      options,
    },
    {
      code: `<button data-command="note.new" onClick={linkHandler}>New</button>;`,
      options,
    },
    {
      code: `<button data-command={cmd.id} onClick={() => commands.run(cmd.id)}>Dynamic</button>;`,
      options,
    },
    {
      code: `<button data-ui="dismiss" onClick={onClose}>Cancel</button>;`,
      options,
    },
    {
      code: `<a href="/about">Static link without onClick</a>;`,
      options,
    },
    {
      code: `<a href="/" data-ui="item" onClick={open}>Note</a>;`,
      options,
    },
  ],
  invalid: [
    {
      code: `<button onClick={save}>Save</button>;`,
      options,
      errors: [{ messageId: 'unmarked' }],
    },
    {
      code: `<a href="#" onClick={go}>Go</a>;`,
      options,
      errors: [{ messageId: 'unmarked' }],
    },
    {
      code: `<button data-ui="bogus" onClick={go}>Go</button>;`,
      options,
      errors: [{ messageId: 'unmarked' }],
    },
    {
      code: `<button data-command="app.doesNotExist" onClick={() => commands.run('app.doesNotExist')}>Bad</button>;`,
      options,
      errors: [{ messageId: 'unknownCommand' }],
    },
    {
      code: `<button data-command="app.settings" onClick={openDirectly}>Settings</button>;`,
      options,
      errors: [{ messageId: 'bypassRegistry' }],
    },
  ],
});
