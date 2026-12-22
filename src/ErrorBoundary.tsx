import { Component, type ReactNode } from "react";

/** If a page breaks, say so on that page and keep the tabs working, rather than going blank. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section>
        <h1>Something went wrong on this page</h1>
        <p className="muted">Your recipes are safe. Try loading it again, or use the tabs to go somewhere else.</p>
        <button className="button primary" onClick={() => location.reload()}>
          Load again
        </button>
      </section>
    );
  }
}
