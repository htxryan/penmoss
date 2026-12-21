// @ts-check
import { commandCoverage } from './command-coverage.js';
import { confirmTitleCase } from './confirm-title-case.js';
import { noEmptyCatch } from './no-empty-catch.js';
import { noLiteralColours } from './no-literal-colours.js';
import { trackedControl } from './tracked-control.js';

export const penmossLintPlugin = {
  rules: {
    'no-literal-colours': noLiteralColours,
    'tracked-control': trackedControl,
    'command-coverage': commandCoverage,
    'confirm-title-case': confirmTitleCase,
    'no-empty-catch': noEmptyCatch,
  },
};
