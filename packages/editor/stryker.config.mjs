// Mutation testing of editor's critical files (PEN-402): `task mutation -- editor`.
import { strykerConfig } from '../../scripts/stryker-shared.mjs';

export default strykerConfig(['src/collab/binding.ts']);
