import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import { noEmptyCatch } from '../src/no-empty-catch.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    ecmaVersion: 2024,
    sourceType: 'module',
  },
});

tester.run('no-empty-catch', noEmptyCatch, {
  valid: [
    'try { a(); } catch { return null; }',
    'try { a(); } catch (e) { console.error(e); }',
    'promise.catch(() => null);',
    'promise.catch(() => false);',
    'promise.catch(() => ({}));',
    'promise.catch((err) => handle(err));',
    'bestEffort(() => a());',
    'void bestEffort(promise);',
  ],
  invalid: [
    {
      code: 'try { a(); } catch {}',
      errors: [{ messageId: 'emptyCatch' }],
    },
    {
      code: 'try { a(); } catch (e) { /* ignored */ }',
      errors: [{ messageId: 'emptyCatch' }],
    },
    {
      code: 'promise.catch(() => {});',
      errors: [{ messageId: 'emptyPromiseCatch' }],
    },
    {
      code: 'promise.catch(() => undefined);',
      errors: [{ messageId: 'emptyPromiseCatch' }],
    },
    {
      code: 'promise.catch(() => void 0);',
      errors: [{ messageId: 'emptyPromiseCatch' }],
    },
    {
      code: 'promise.catch(function () {});',
      errors: [{ messageId: 'emptyPromiseCatch' }],
    },
  ],
});
