// Mutation testing of model's critical files (PEN-402): `task mutation -- model`.
import { strykerConfig } from '../../scripts/stryker-shared.mjs';

export default strykerConfig([
  'src/edit-engine.ts',
  'src/revert.ts',
  'src/history.ts',
  'src/markdown.ts',
]);
