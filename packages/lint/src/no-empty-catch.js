// @ts-check

/**
 * Disallows silent empty `catch {}` blocks and empty `.catch(() => {})` / `.catch(() => undefined)`
 * handlers. Use `bestEffort(...)` from `@penmoss/core/best-effort` when a failure is intentionally
 * ignored, or handle / return a fallback value explicitly (PEN-411).
 */

/** @param {any} node */
function isUndefinedExpr(node) {
  if (!node) return false;
  if (node.type === 'Identifier' && node.name === 'undefined') return true;
  if (node.type === 'UnaryExpression' && node.operator === 'void') return true;
  return false;
}

/** @param {any} fn */
function isEmptyCatchHandler(fn) {
  if (!fn) return false;
  if (fn.type === 'ArrowFunctionExpression') {
    if (fn.body.type === 'BlockStatement') return fn.body.body.length === 0;
    return isUndefinedExpr(fn.body);
  }
  if (fn.type === 'FunctionExpression') {
    return fn.body.type === 'BlockStatement' && fn.body.body.length === 0;
  }
  return false;
}

/** @type {import('eslint').Rule.RuleModule} */
export const noEmptyCatch = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow silent empty catch blocks and empty .catch() handlers; use bestEffort() from @penmoss/core/best-effort instead.',
    },
    schema: [],
    messages: {
      emptyCatch:
        'Do not swallow errors with an empty catch block; use bestEffort() from @penmoss/core/best-effort or handle the error.',
      emptyPromiseCatch:
        'Do not swallow rejections with an empty .catch(); use bestEffort() from @penmoss/core/best-effort or handle the rejection.',
    },
  },
  create(context) {
    return {
      CatchClause(node) {
        if (node.body.body.length === 0) {
          context.report({ node, messageId: 'emptyCatch' });
        }
      },
      CallExpression(node) {
        if (
          node.callee.type === 'MemberExpression' &&
          !node.callee.computed &&
          node.callee.property.type === 'Identifier' &&
          node.callee.property.name === 'catch' &&
          node.arguments.length === 1
        ) {
          const handler = node.arguments[0];
          if (handler && isEmptyCatchHandler(handler)) {
            context.report({ node: handler, messageId: 'emptyPromiseCatch' });
          }
        }
      },
    };
  },
};
