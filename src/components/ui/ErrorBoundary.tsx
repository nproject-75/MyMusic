import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Keeps a rendering error from blanking the whole player. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('MyMusic UI error', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-bg px-6">
          <div className="max-w-md rounded-3xl border border-line bg-surface p-8 text-center">
            <h1 className="text-xl font-semibold text-ink">Something went wrong</h1>
            <p className="mt-2 text-sm text-dim">
              The interface hit an unexpected error. Your music is still stored safely in this browser.
            </p>
            <p className="mt-3 break-words rounded-lg bg-black/20 px-3 py-2 text-left text-[11px] text-faint">{this.state.error.message}</p>
            <button type="button" className="btn btn-primary mt-5 h-10 px-5 text-sm" onClick={() => window.location.reload()}>
              Reload MyMusic
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
