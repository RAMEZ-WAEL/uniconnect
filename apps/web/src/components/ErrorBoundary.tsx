import { Component, type ReactNode } from 'react';

/** Last resort for a bug in a page: a readable message with a way out instead of a blank window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="state state-error" role="alert">
        <h1>This page could not be shown</h1>
        <span>No data was changed. Reload the page, or go back to the dashboard.</span>
        <a href="/">Go to the dashboard</a>
      </div>
    );
  }
}
