/**
 * What stands in for a part of the app that couldn't be drawn: its code never came (offline, or
 * the server has a newer version), or it threw. Without one, React takes the whole window down
 * with it.
 */
import { Component, type ReactNode } from 'react';
import { Icon } from '@penmoss/ui/icons';

function PartProblem({
  what,
  onRetry,
}: {
  readonly what: string | undefined;
  readonly onRetry: () => void;
}) {
  return (
    <div className="empty-state compact" role="alert" data-testid="part-problem">
      <h2>{what ? `Couldn’t Load ${what}` : 'Something Went Wrong'}</h2>
      <p>
        {navigator.onLine
          ? 'Try again, or reload Penmoss.'
          : 'This device is offline. Connect it, then try again.'}
      </p>
      <div className="empty-actions">
        <button
          type="button"
          className="btn"
          data-ui="submit"
          data-event="part.retry"
          data-testid="part-retry"
          onClick={onRetry}
        >
          <Icon name="refresh" />
          Try Again
        </button>
        {navigator.onLine ? (
          <button
            type="button"
            className="btn"
            data-ui="submit"
            data-event="part.reload"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        ) : null}
      </div>
    </div>
  );
}

interface PartBoundaryProps {
  /** What it holds, as the heading names it (`the Graph`); without one, Something Went Wrong. */
  readonly what?: string;
  /** A new page in the same place starts clean. */
  readonly resetKey?: string;
  readonly onRetry?: () => void;
  readonly children: ReactNode;
}

interface PartBoundaryState {
  readonly failed: boolean;
  readonly resetKey: string | undefined;
}

export class PartBoundary extends Component<PartBoundaryProps, PartBoundaryState> {
  override state: PartBoundaryState = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<PartBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: PartBoundaryProps,
    state: PartBoundaryState,
  ): Partial<PartBoundaryState> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <PartProblem
        what={this.props.what}
        onRetry={() => {
          this.props.onRetry?.();
          this.setState({ failed: false });
        }}
      />
    );
  }
}
