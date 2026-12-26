import { Component } from "react";
import { AlertTriangle, RotateCcw, Trash2 } from "lucide-react";

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
    this.handleReset = this.handleReset.bind(this);
    this.handleReload = this.handleReload.bind(this);
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    // Intentionally avoid logging user file names, room codes, or payload details.
  }

  handleReset() {
    try {
      this.props.onReset?.();
    } catch {
      // Fall back to clearing boundary state even if callback throws.
    }
    this.setState({ hasError: false });
  }

  handleReload() {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <section
        className="rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm sm:p-8"
        role="alert"
        aria-live="assertive"
      >
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">
          Something went wrong in the workspace
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600">
          No files were uploaded or saved to disk. Reset the workspace to clear
          in-memory state and start fresh.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800"
          >
            <Trash2 className="h-4 w-4" />
            Reset &amp; Wipe Memory
          </button>
          <button
            type="button"
            onClick={this.handleReload}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <RotateCcw className="h-4 w-4" />
            Reload Page
          </button>
        </div>
      </section>
    );
  }
}
