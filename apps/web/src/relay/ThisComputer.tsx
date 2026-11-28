/**
 * Is This Your Computer? (PEN-202, A1712): asked once per browser at a relay's `/app`, before any
 * notebook opens, in the app's own confirm dialog. The two answers are equal: neither is the
 * default, and Escape leaves the question open.
 */
import { ConfirmDialog } from '../shell/ConfirmDialog';
import type { BrowserMode } from './this-browser';

export function ThisComputerQuestion({ answer }: { readonly answer: (mode: BrowserMode) => void }) {
  return (
    <ConfirmDialog
      title="Is This Your Computer?"
      dialog="this-computer"
      testId="this-computer"
      onCancel={() => undefined}
      onSubmit={() => undefined}
    >
      <p>
        On your own computer, Penmoss keeps your notebooks in this browser, so they open at once
        next time. On a shared computer it keeps nothing: closing the tab forgets your notes and
        signs you out.
      </p>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="option"
          data-event="browser.this-computer.shared"
          onClick={() => answer('shared')}
        >
          Shared Computer
        </button>
        <button
          type="button"
          className="btn"
          data-ui="option"
          data-event="browser.this-computer.mine"
          onClick={() => answer('kept')}
        >
          My Computer
        </button>
      </div>
    </ConfirmDialog>
  );
}
