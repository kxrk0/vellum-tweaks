import React from 'react';
import { t } from '@/i18n';

interface Props {
  children: React.ReactNode;
  fallback?: React.ComponentType<{ error: Error; reset: () => void }>;
}
interface State { error: Error | null; }

export class ErrorBoundary extends React.Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State { return { error }; }

  override componentDidCatch(error: Error, info: React.ErrorInfo) {
    void window.api?.crash?.record({
      source: 'renderer',
      type: 'react',
      message: error.message,
      stack: error.stack,
      context: { componentStack: info.componentStack ?? undefined },
    });
  }

  reset = () => { this.setState({ error: null }); };

  override render() {
    if (this.state.error) {
      const Fallback = this.props.fallback ?? DefaultCrashOverlay;
      return <Fallback error={this.state.error} reset={this.reset} />;
    }
    return this.props.children;
  }
}

const DefaultCrashOverlay: React.FC<{ error: Error; reset: () => void }> = ({ error, reset }) => {
  const [copied, setCopied] = React.useState(false);
  const stack = `${error.message}\n\n${error.stack ?? ''}`;
  return (
    <div className="vlm-crash-overlay">
      <div className="vlm-crash-card">
        <div className="vlm-crash-eyebrow">CRASH</div>
        <div className="vlm-crash-title">{t('crash.title')}</div>
        <div className="vlm-crash-subtitle">{error.message}</div>
        <pre className="vlm-crash-stack">{stack}</pre>
        <div className="vlm-crash-actions">
          <button onClick={reset} className="vlm-crash-btn-primary">{t('crash.tryAgain')}</button>
          <button
            onClick={async () => {
              await navigator.clipboard.writeText(stack);
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }}
            className="vlm-crash-btn-ghost"
          >
            {copied ? t('common.copied') : t('crash.copyStack')}
          </button>
          <button onClick={() => location.reload()} className="vlm-crash-btn-ghost">{t('crash.reload')}</button>
        </div>
      </div>
    </div>
  );
};
