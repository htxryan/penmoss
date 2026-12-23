import { Icon, type IconName } from '@penmoss/ui/icons';
import type { ReactNode } from 'react';

/** What a surface says with nothing of its own to show, drawn as the app's own empty pages are. */
export function ExtensionEmpty({
  icon,
  title,
  testId,
  action,
  children,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly testId?: string;
  /** Its button, under the words. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="empty-state" data-testid={testId}>
      <span className="empty-icon" aria-hidden="true">
        <Icon name={icon} size={28} />
      </span>
      <h2>{title}</h2>
      <p>{children}</p>
      {action ? <div className="empty-actions">{action}</div> : null}
    </div>
  );
}

/** “Opening the note…”, as the app says it. */
export function ExtensionLoading({ children }: { readonly children: ReactNode }) {
  return (
    <p className="graph-loading" role="status">
      <span className="spinner" aria-hidden="true" />
      {children}
    </p>
  );
}
