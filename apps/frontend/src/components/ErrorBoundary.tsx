import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  label?: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.label ?? 'ui'}]`, error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-3 rounded-xl border border-rose-500/30 bg-rose-950/20 p-6 text-center text-slate-200">
        <p className="text-sm font-semibold text-rose-300">
          {this.props.label ? `${this.props.label} encountered an error` : 'Something went wrong'}
        </p>
        <p className="max-w-md text-xs text-slate-400">{this.state.message}</p>
        <button
          type="button"
          onClick={this.handleReset}
          className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
        >
          Retry
        </button>
      </div>
    );
  }
}
