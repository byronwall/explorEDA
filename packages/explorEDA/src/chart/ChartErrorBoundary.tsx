import { Component, type ReactNode } from "react";

type DrawInputs = { resetKey: string; rows: unknown[] };
type DrawState = DrawInputs & { error?: Error };

/**
 * Keeps a failure inside one chart or settings panel. A stored summary can
 * arrive before its rows, so retry when either the config or the rows change.
 */
export class ChartErrorBoundary extends Component<
  DrawInputs & { children: ReactNode },
  DrawState
> {
  state: DrawState = { resetKey: this.props.resetKey, rows: this.props.rows };

  static getDerivedStateFromProps(
    { resetKey, rows }: DrawInputs,
    state: DrawState
  ) {
    return resetKey === state.resetKey && rows === state.rows
      ? null
      : { error: undefined, resetKey, rows };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <p className="eda-standalone eda-standalone-error" role="alert">
          This chart can't draw: {this.state.error.message}
        </p>
      );
    }
    return this.props.children;
  }
}
