// @ts-check
/**
 * ESLint rule `penmoss/command-coverage` (T20, FR-NAV-1, PEN-411): every `<button>` and every
 * clickable `<a>` (`onClick={...}`) in the web app must either name a registered command
 * (`data-command="<id>"` or dynamic `data-command={...}`) and run it via `commands.run('<id>'...)`,
 * or state its UI role with `data-ui="submit|dismiss|item|option|menu"`.
 *
 * Replaces `apps/web/test/unit/command-coverage.test.ts`.
 */
import { COMMAND_SPECS } from '@penmoss/core/commands';

const DEFAULT_COMMAND_IDS = new Set(COMMAND_SPECS.map((spec) => spec.id));
const UI_KINDS = new Set(['submit', 'dismiss', 'item', 'option', 'menu']);
const DELEGATE_ALLOWLIST = /linkHandler|onCustomise|setDraft|setDeleting|askDelete/;

/**
 * @param {any} opening JSXOpeningElement
 * @param {string} name
 */
function attribute(opening, name) {
  return opening.attributes.find(
    (/** @type {any} */ attr) =>
      attr.type === 'JSXAttribute' &&
      attr.name?.type === 'JSXIdentifier' &&
      attr.name.name === name,
  );
}

/**
 * @param {any} attr JSXAttribute | undefined
 * @returns {string | null}
 */
function staticString(attr) {
  if (!attr?.value) return null;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return attr.value.value;
  }
  if (
    attr.value.type === 'JSXExpressionContainer' &&
    attr.value.expression?.type === 'Literal' &&
    typeof attr.value.expression.value === 'string'
  ) {
    return attr.value.expression.value;
  }
  return null;
}

/** @type {import('eslint').Rule.RuleModule} */
export const commandCoverage = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require every button and clickable link to declare a known data-command (run through commands.run) or a data-ui kind.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          commandIds: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      unmarked:
        '<{{tag}}> must declare data-command="<id>" or data-ui="submit|dismiss|item|option|menu".',
      unknownCommand: 'Unknown command "{{command}}" in data-command.',
      bypassRegistry:
        'Button with data-command="{{command}}" must invoke commands.run(\'{{command}}\') in its handler.',
    },
  },
  create(context) {
    const option = context.options[0];
    const knownIds =
      option && Array.isArray(option.commandIds) ? new Set(option.commandIds) : DEFAULT_COMMAND_IDS;
    const sourceCode = context.sourceCode;

    return {
      JSXOpeningElement(/** @type {any} */ node) {
        if (node.name?.type !== 'JSXIdentifier') return;
        const tag = node.name.name;
        if (tag !== 'button' && tag !== 'a') return;
        if (tag === 'a' && !attribute(node, 'onClick')) return;

        const commandAttr = attribute(node, 'data-command');
        const uiAttr = attribute(node, 'data-ui');
        const command = staticString(commandAttr);
        const dynamicCommand = Boolean(commandAttr && !command);
        const kind = staticString(uiAttr);

        if (command !== null) {
          if (!knownIds.has(command)) {
            context.report({ node: commandAttr, messageId: 'unknownCommand', data: { command } });
            return;
          }
          const tagText = sourceCode.getText(node);
          if (
            !DELEGATE_ALLOWLIST.test(tagText) &&
            !tagText.includes(`commands.run('${command}'`) &&
            !tagText.includes(`commands.run("${command}"`)
          ) {
            context.report({ node, messageId: 'bypassRegistry', data: { command } });
          }
          return;
        }

        if (!dynamicCommand && !(kind !== null && UI_KINDS.has(kind))) {
          context.report({ node, messageId: 'unmarked', data: { tag } });
        }
      },
    };
  },
};
