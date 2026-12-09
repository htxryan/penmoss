/**
 * A page's access (PEN-297 T7): the prompt when its page.json asks for something new, with Allow
 * and Don't Allow as equal answers, and Page Permissions… in More, which shows each thing it asks
 * on or off. Both are this device's answer for this page alone (P4).
 */
import type { PageAccessItem } from '@penmoss/plugins';
import { useState } from 'react';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { thisDevice } from '../theme/device-only';

/** Allow “Name” To…? */
export function PageAccessPrompt({
  title,
  items,
  onAnswer,
}: {
  readonly title: string;
  readonly items: readonly PageAccessItem[];
  readonly onAnswer: (allow: boolean) => void;
}) {
  return (
    <ConfirmDialog
      title={
        <>
          Allow <span data-user-text>{title || 'Untitled Page'}</span> To…
        </>
      }
      testId="page-access"
      dialog="pageAccess"
      onCancel={() => onAnswer(false)}
      onSubmit={() => onAnswer(true)}
    >
      <ul className="plugin-asks" data-testid="page-access-asks">
        {items.map((item) => (
          <li key={item.id} data-user-text={item.host ? '' : undefined}>
            {item.label}
          </li>
        ))}
      </ul>
      <p className="t-meta">Only this page, and only on {thisDevice()}.</p>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="page.access.deny"
          onClick={() => onAnswer(false)}
        >
          Don’t Allow
        </button>
        <button type="submit" className="btn" data-ui="submit" data-event="page.access.allow">
          Allow
        </button>
      </div>
    </ConfirmDialog>
  );
}

/** Page Permissions…: each thing the page asks, on or off. */
export function PagePermissionsDialog({
  items,
  onSave,
  onClose,
}: {
  readonly items: readonly (PageAccessItem & { readonly on: boolean })[];
  readonly onSave: (on: readonly string[]) => void;
  readonly onClose: () => void;
}) {
  const [on, setOn] = useState(() => new Set(items.filter((i) => i.on).map((i) => i.id)));
  return (
    <ConfirmDialog
      title="Page Permissions"
      testId="page-permissions"
      dialog="pagePermissions"
      onCancel={onClose}
      onSubmit={() => {
        onSave([...on]);
        onClose();
      }}
    >
      {items.length === 0 ? (
        <p data-testid="page-permissions-none">
          This page asks for nothing beyond its own files. A page asks in its page.json.
        </p>
      ) : (
        <ul className="page-permissions" data-testid="page-permissions-list">
          {items.map((item) => (
            <li key={item.id}>
              <label>
                <input
                  type="checkbox"
                  checked={on.has(item.id)}
                  data-event="page.permissions.toggle"
                  data-testid="page-permission"
                  onChange={(event) => {
                    const next = new Set(on);
                    if (event.target.checked) next.add(item.id);
                    else next.delete(item.id);
                    setOn(next);
                  }}
                />{' '}
                <span data-user-text={item.host ? '' : undefined}>{item.label}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="t-meta">Only this page, and only on {thisDevice()}.</p>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="page.permissions.cancel"
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          data-ui="submit"
          data-event="page.permissions.save"
          disabled={items.length === 0}
        >
          Save
        </button>
      </div>
    </ConfirmDialog>
  );
}
