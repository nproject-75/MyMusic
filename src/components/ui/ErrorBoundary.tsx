import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Compact inline card instead of the full-screen takeover (section-level boundaries). */
  compact?: boolean;
  /** Heading shown in the fallback. */
  title?: string;
  /** Explanatory line shown under the heading. */
  description?: string;
  /**
   * When this value changes, a caught error is cleared and children are
   * retried (e.g. the current route path — navigating away always wins).
   */
  resetKey?: string;
  /** Extra classes on the compact fallback card (e.g. fixed positioning for overlays). */
  className?: string;
  /**
   * Custom fallback rendered instead of the built-in card when provided
   * (pass null for "render nothing" — e.g. a crashing account chip inside
   * the TopBar must never blank the header).
   */
  fallback?: ReactNode;
}

interface State {
  error: Error | null;
  resetKey?: string;
}

/**
 * Keeps a rendering error from blanking the whole app. The root instance
 * (App) is the last resort; section-level instances (compact) contain
 * failures to one page/dialog so cloud outages or render bugs elsewhere
 * never white-screen the player or the local library.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null, resetKey: this.props.resetKey });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('MyMusic UI error', error, info.componentStack);
  }

  retry = () => {
    this.setState({ error: null, resetKey: this.props.resetKey });
  };

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;

    const title = this.props.title ?? 'Something went wrong';
    const description =
      this.props.description ??
      'This section hit an unexpected error. Your music is still stored safely in this browser.';

    if (this.props.compact) {
      return (
        <div
          role="alert"
          className={this.props.className ?? 'mx-auto w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-center'}
        >
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-dim">{description}</p>
          <p className="mt-3 break-words rounded-lg bg-black/20 px-3 py-2 text-left text-[11px] text-faint">
            {this.state.error.message}
          </p>
          <button type="button" className="btn btn-primary mt-4 h-9 px-4 text-sm" onClick={this.retry}>
            Try again
          </button>
        </div>
      );
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-bg px-6">
        <div className="max-w-md rounded-3xl border border-line bg-surface p-8 text-center">
          <h1 className="text-xl font-semibold text-ink">{title}</h1>
          <p className="mt-2 text-sm text-dim">{description}</p>
          <p className="mt-3 break-words rounded-lg bg-black/20 px-3 py-2 text-left text-[11px] text-faint">{this.state.error.message}</p>
          <button type="button" className="btn btn-primary mt-5 h-10 px-5 text-sm" onClick={() => window.location.reload()}>
            Reload MyMusic
          </button>
        </div>
      </div>
    );
  }
}
