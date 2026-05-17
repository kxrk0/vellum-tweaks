import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Rendered when the boundary catches. Receives the caught error. */
  fallback?: (error: Error, reset: () => void) => ReactNode;
  /** Optional label for diagnostics (e.g. "GameDetailModal"). */
  label?: string;
}

interface State {
  error: Error | null;
}

/**
 * Catches render-phase errors in any subtree so a single broken component
 * (e.g. a modal) cannot wipe the entire app to a blank canvas. Without
 * this, an uncaught throw in GameDetailModal collapsed the Suspense
 * subtree on click and the user saw only the body grid.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    const label = this.props.label ?? 'unknown';
    // eslint-disable-next-line no-console
    console.error(`[ErrorBoundary:${label}]`, error, info?.componentStack);
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    if (this.props.fallback) {
      return this.props.fallback(error, this.reset);
    }

    return (
      <div
        className="m-6 rounded-2xl border p-6 text-[13px]"
        style={{
          borderColor: 'rgba(238,0,0,0.35)',
          background: 'rgba(238,0,0,0.06)',
          color: 'var(--text-primary)'
        }}
      >
        <div className="font-display text-[15px] font-semibold text-danger">
          Bir şey ters gitti
        </div>
        <div className="mt-1 text-text-secondary">
          {error.message || 'Beklenmeyen hata.'}
        </div>
        <button
          type="button"
          onClick={this.reset}
          className="mt-4 inline-flex h-9 items-center rounded-lg border border-border-default bg-bg-elevated px-3 text-[12px] font-medium text-text-primary hover:border-border-strong"
        >
          Tekrar dene
        </button>
      </div>
    );
  }
}
