import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(readable);
      if (parsed?.error) {
        readable = `${parsed.error} (${parsed.operationType || 'sync'})`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error) {
    console.error('Recordar ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F6F7F4] dark:bg-[#111312] p-6">
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-[#1B1E1C] border border-[#E2E6DF] dark:border-[#2C312E] p-8 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FAD2CF] dark:bg-[#8C1D18]/40 text-[#C5221F] dark:text-[#F28B82]">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
              Something interrupted sync
            </h2>
            <p className="mt-2 text-sm text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex items-center justify-center gap-2 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] px-5 py-2.5 text-sm font-medium text-white dark:text-[#111312] hover:opacity-90 transition-opacity cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              Reload Recordar
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
