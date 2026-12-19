// Mutation testing of git-notebook's critical files (PEN-402): `task mutation -- git-notebook`.
import { strykerConfig } from '../../scripts/stryker-shared.mjs';

export default strykerConfig(['src/engine/engine.ts', 'src/render.ts', 'src/local/mcp.ts']);
