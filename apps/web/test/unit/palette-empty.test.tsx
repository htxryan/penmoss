// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { CommandCenter, memoryBindings } from '../../src/commands/center';
import { COMMANDS } from '../../src/commands/definitions';
import { CommandsContext } from '../../src/commands/hooks';
import { Palette } from '../../src/commands/Palette';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const none = () => {};

it('Quick Open in a notebook with no notes says there are none', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CommandsContext.Provider value={new CommandCenter(COMMANDS, memoryBindings())}>
        <Palette mode="notes" list={[]} onRunCommand={none} onOpenNote={none} onClose={none} />
      </CommandsContext.Provider>,
    ),
  );
  expect(document.querySelector('.dlg-empty')?.textContent).toBe('No notes yet.');
  act(() => root.unmount());
  host.remove();
});
