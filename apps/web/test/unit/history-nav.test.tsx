import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CommandCenter, memoryBindings } from '../../src/commands/center';
import { COMMANDS } from '../../src/commands/definitions';
import { CommandsContext } from '../../src/commands/hooks';
import { HistoryNav } from '../../src/shell/HistoryNav';

describe('Back and Forward (T45; T51, A943)', () => {
  it('names each button, with its keys in its tooltip', () => {
    const html = renderToString(
      <CommandsContext.Provider value={new CommandCenter(COMMANDS, memoryBindings())}>
        <HistoryNav testIdPrefix="app" />
      </CommandsContext.Provider>,
    );
    expect(html).toContain('class="history-nav"');
    expect(html).toContain('data-command="window.back"');
    expect(html).toContain('data-command="window.forward"');
    expect(html).toMatch(/aria-label="Forward"[^>]*data-tip="Forward \(/);
  });
});
