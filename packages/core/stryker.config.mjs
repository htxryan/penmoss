// Mutation testing of core's critical files (PEN-402): `task mutation -- core`.
import { strykerConfig } from '../../scripts/stryker-shared.mjs';

export default strykerConfig(['src/markdown/parse.ts', 'src/markdown/serialize.ts', 'src/diff.ts']);
