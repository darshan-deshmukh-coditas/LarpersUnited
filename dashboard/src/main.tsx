import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import "./styles.css";

/** A render error shows what broke and a reload button, never a blank white page. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" style={{ padding: 24, fontFamily: "system-ui, sans-serif", maxWidth: 760 }}>
        <h1 style={{ fontSize: 18, marginBottom: 8 }}>The dashboard hit an error</h1>
        <p style={{ marginBottom: 8 }}>
          If the server was started before the last update, restart it (<code>npm run dashboard</code>
          ), then reload.
        </p>
        <pre style={{ whiteSpace: "pre-wrap", background: "#f4f4f5", padding: 12, fontSize: 12 }}>
          {error.message}
        </pre>
        <button type="button" onClick={() => window.location.reload()} style={{ marginTop: 12 }}>
          Reload
        </button>
      </div>
    );
  }
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}
