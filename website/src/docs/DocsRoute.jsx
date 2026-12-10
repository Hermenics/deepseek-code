import React, { lazy, Suspense } from "react";

const DocsApp = lazy(() => import("./DocsApp"));

class DocsErrorBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="p-8">
        <p role="alert">The documentation could not load.</p>
        <button className="mt-2 underline" onClick={() => window.location.reload()} type="button">
          Reload page
        </button>
      </main>
    );
  }
}

export default function DocsRoute() {
  return (
    <DocsErrorBoundary>
      <Suspense fallback={<main role="status">Loading documentation…</main>}>
        <DocsApp />
      </Suspense>
    </DocsErrorBoundary>
  );
}
