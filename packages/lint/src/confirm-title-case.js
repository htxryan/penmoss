// @ts-check
/**
 * ESLint rule `penmoss/confirm-title-case` (PEN-137 ac44, A938 amended, PEN-411): every
 * confirmation asks in Title Case.
 *
 * - Web (`ConfirmBlock`, `ConfirmDialog`, `BatchDialog`): `title` must resolve statically and pass
 *   `isTitleCase`; every `<button>` inside it must pass `isTitleCase`.
 * - Hand-made `role="alertdialog"` outside `shell/ConfirmBlock.tsx` is forbidden so no inline
 *   confirmation ships without a title.
 * - Desktop (`*.showMessageBox({ message, buttons })`): `message` and `buttons` literals must pass
 *   `isTitleCase`.
 *
 * Replaces `apps/web/test/unit/confirm-title-case.test.ts`.
 */
import { ANALYTICS_COPY, analyticsCopy } from '@penmoss/analytics/copy-strings';
import { TAG_NOTES_COPY } from '@penmoss/core/tag-notes';
import { isTitleCase, titleCaseProblem } from '@penmoss/core/title-case';

const CONFIRMS = new Set(['ConfirmBlock', 'ConfirmDialog', 'BatchDialog']);

/** @param {any} opening @param {string} name */
function attribute(opening, name) {
  return opening.attributes.find(
    (/** @type {any} */ attr) =>
      attr.type === 'JSXAttribute' &&
      attr.name?.type === 'JSXIdentifier' &&
      attr.name.name === name,
  );
}

/** @param {any} node @param {(child: any) => void} visit */
function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (
      key === 'parent' ||
      key === 'loc' ||
      key === 'range' ||
      key === 'tokens' ||
      key === 'comments'
    ) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) walkAst(item, visit);
    } else if (value && typeof value === 'object' && typeof value.type === 'string') {
      walkAst(value, visit);
    }
  }
}

/** @param {any} program */
function buildFileIndex(program) {
  /** @type {Map<string, any>} */
  const constants = new Map();
  /** @type {any[]} */
  const titleProps = [];
  walkAst(program, (node) => {
    if (
      node.type === 'VariableDeclarator' &&
      node.id?.type === 'Identifier' &&
      node.init &&
      !constants.has(node.id.name)
    ) {
      constants.set(node.id.name, node.init);
    } else if (
      node.type === 'Property' &&
      !node.computed &&
      node.key?.type === 'Identifier' &&
      node.key.name === 'title' &&
      node.parent?.type === 'ObjectExpression'
    ) {
      titleProps.push(node.value);
    }
  });
  return { constants, titleProps };
}

/**
 * Resolves an expression or JSX value to all possible static strings (`X` for placeholders/user
 * text), or `null` when it cannot be read statically.
 *
 * @param {any} node
 * @param {{ constants: Map<string, any>, titleProps: any[] }} index
 * @param {Set<any>} [seen]
 * @returns {string[] | null}
 */
function texts(node, index, seen = new Set()) {
  if (!node || seen.has(node)) return null;
  if (node.type === 'JSXExpressionContainer') {
    return node.expression && node.expression.type !== 'JSXEmptyExpression'
      ? texts(node.expression, index, seen)
      : null;
  }
  if (node.type === 'JSXElement' && attribute(node.openingElement, 'data-user-text')) {
    return ['X'];
  }
  if (node.type === 'JSXFragment' || node.type === 'JSXElement') {
    let out = [''];
    for (const child of node.children ?? []) {
      if (child.type === 'JSXText') {
        if (/^\s*\n\s*$/.test(child.value)) continue;
        const clean = child.value.replace(/^\s*\n\s*|\s*\n\s*$/g, '').replace(/\s*\n\s*/g, ' ');
        out = out.map((start) => start + clean);
      } else {
        const inner = texts(child, index, seen);
        if (!inner) return null;
        out = out.flatMap((start) => inner.map((part) => start + part));
      }
    }
    return out;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') return [node.value];
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression'
  ) {
    return texts(node.expression, index, seen);
  }
  if (node.type === 'ConditionalExpression') {
    const yes = texts(node.consequent, index, seen);
    const no = texts(node.alternate, index, seen);
    return yes && no ? [...yes, ...no] : null;
  }
  if (node.type === 'TemplateLiteral') {
    let out = [node.quasis[0]?.value?.cooked ?? ''];
    for (let i = 0; i < node.expressions.length; i++) {
      const inner = texts(node.expressions[i], index, seen);
      const parts = Array.isArray(inner) ? inner : ['X'];
      const tail = node.quasis[i + 1]?.value?.cooked ?? '';
      out = out.flatMap((start) => parts.map((part) => start + part + tail));
    }
    return out;
  }
  if (
    node.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    /^(copy|analyticsCopy)$/.test(node.callee.name)
  ) {
    const keyNode = node.arguments?.[0];
    if (
      keyNode?.type === 'Literal' &&
      typeof keyNode.value === 'string' &&
      Object.hasOwn(ANALYTICS_COPY, keyNode.value)
    ) {
      return [analyticsCopy(/** @type {any} */ (keyNode.value), 'mac').replace(/\{\w+\}/g, 'X')];
    }
    return null;
  }
  if (
    node.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    node.callee.name === 'tagNotesTitle'
  ) {
    return [
      TAG_NOTES_COPY.titleAdd.replace(/\{\w+\}/g, 'X'),
      TAG_NOTES_COPY.titleRemove.replace(/\{\w+\}/g, 'X'),
    ];
  }
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.object?.type === 'Identifier' &&
    node.object.name === 'TAG_NOTES_COPY' &&
    node.property?.type === 'Identifier' &&
    Object.hasOwn(TAG_NOTES_COPY, node.property.name)
  ) {
    return [
      TAG_NOTES_COPY[/** @type {keyof typeof TAG_NOTES_COPY} */ (node.property.name)].replace(
        /\{\w+\}/g,
        'X',
      ),
    ];
  }
  if (node.type === 'Identifier') {
    const init = index.constants.get(node.name);
    if (!init) return null;
    const next = new Set(seen);
    next.add(node);
    return texts(init, index, next);
  }
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.property?.type === 'Identifier' &&
    node.property.name === 'title'
  ) {
    const next = new Set(seen);
    next.add(node);
    const built = index.titleProps.map((prop) => texts(prop, index, next));
    return built.length > 0 && built.every((each) => each !== null) ? built.flat() : null;
  }
  return null;
}

/** @param {any} node */
function isShowMessageBox(node) {
  if (node.callee?.type === 'Identifier') return node.callee.name === 'showMessageBox';
  if (
    node.callee?.type === 'MemberExpression' &&
    !node.callee.computed &&
    node.callee.property?.type === 'Identifier'
  ) {
    return node.callee.property.name === 'showMessageBox';
  }
  return false;
}

/** @type {import('eslint').Rule.RuleModule} */
export const confirmTitleCase = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require confirmation titles, confirmation buttons, and native showMessageBox prompts to use Title Case; forbid loose role="alertdialog".',
    },
    schema: [],
    messages: {
      unreadTitle:
        'Confirmation title could not be read statically; use a string/template literal, local const, or analytics copy key.',
      titleCase: '{{problem}}',
      looseAlertDialog:
        'Inline confirmations must use ConfirmBlock instead of a hand-made role="alertdialog".',
    },
  },
  create(context) {
    const filename = context.filename.replace(/\\/g, '/');
    const isBatchFrame = filename.endsWith('/shell/BatchDialog.tsx');
    const isConfirmBlock = filename.endsWith('/shell/ConfirmBlock.tsx');
    /** @type {{ constants: Map<string, any>, titleProps: any[] } | null} */
    let index = null;
    const getIndex = () => {
      if (!index) index = buildFileIndex(context.sourceCode.ast);
      return index;
    };

    /** @param {any} node @param {string} text */
    const checkTitleCase = (node, text) => {
      if (!isTitleCase(text)) {
        context.report({
          node,
          messageId: 'titleCase',
          data: { problem: titleCaseProblem(text) ?? `"${text}" is not in Title Case` },
        });
      }
    };

    /** @param {any} root */
    const checkButtons = (root) => {
      const idx = getIndex();
      walkAst(root, (child) => {
        if (
          child.type === 'JSXElement' &&
          child.openingElement?.name?.type === 'JSXIdentifier' &&
          child.openingElement.name.name === 'button'
        ) {
          let words = [''];
          for (const part of child.children ?? []) {
            if (part.type === 'JSXText') {
              words = words.map((start) => start + part.value);
            } else if (
              part.type === 'JSXExpressionContainer' &&
              part.expression &&
              part.expression.type !== 'JSXEmptyExpression'
            ) {
              const inner = texts(part.expression, idx);
              const parts = Array.isArray(inner) ? inner : ['X'];
              words = words.flatMap((start) => parts.map((each) => start + each));
            }
          }
          for (const word of words) {
            const clean = word.replace(/\s+/g, ' ').trim();
            if (clean) checkTitleCase(child, clean);
          }
        }
      });
    };

    return {
      JSXOpeningElement(/** @type {any} */ node) {
        const tag = node.name?.type === 'JSXIdentifier' ? node.name.name : '';
        if (CONFIRMS.has(tag)) {
          if (!isBatchFrame) {
            const titleAttr = attribute(node, 'title');
            if (!titleAttr?.value) {
              context.report({ node, messageId: 'unreadTitle' });
            } else {
              const resolved = texts(titleAttr.value, getIndex());
              if (resolved === null) {
                context.report({ node: titleAttr, messageId: 'unreadTitle' });
              } else {
                for (const text of resolved) checkTitleCase(titleAttr, text);
              }
            }
          }
          if (node.parent?.type === 'JSXElement') {
            checkButtons(node.parent);
          }
        }
        const roleAttr = attribute(node, 'role');
        if (
          roleAttr?.value?.type === 'Literal' &&
          roleAttr.value.value === 'alertdialog' &&
          !isConfirmBlock
        ) {
          context.report({ node: roleAttr, messageId: 'looseAlertDialog' });
        }
      },

      CallExpression(/** @type {any} */ node) {
        if (!isShowMessageBox(node) || !node.arguments || node.arguments.length === 0) return;
        const options = node.arguments[node.arguments.length - 1];
        if (!options || options.type !== 'ObjectExpression') return;
        const idx = getIndex();
        for (const prop of options.properties ?? []) {
          if (prop.type !== 'Property' || prop.computed || prop.key?.type !== 'Identifier') {
            continue;
          }
          if (prop.key.name === 'message') {
            const words = texts(prop.value, idx);
            for (const each of Array.isArray(words) ? words : []) checkTitleCase(prop, each);
          } else if (prop.key.name === 'buttons' && prop.value?.type === 'ArrayExpression') {
            for (const element of prop.value.elements ?? []) {
              const words = texts(element, idx);
              for (const each of Array.isArray(words) ? words : []) checkTitleCase(element, each);
            }
          }
        }
      },
    };
  },
};
