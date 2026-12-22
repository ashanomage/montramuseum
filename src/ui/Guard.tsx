// A fault in one panel (bad data from the API, a wallet that misbehaves) must never black out the museum. Each overlay
// and each 3D add-on sits inside one of these: it logs the error, shows nothing (or a small note), and resets on the
// next change of its key.
import { Component, type ReactNode } from "react";

export class Guard extends Component<{ name: string; children: ReactNode; quiet?: boolean; resetKey?: unknown }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error(`[museum] ${this.props.name} failed:`, e); }
  componentDidUpdate(prev: { resetKey?: unknown }) { if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false }); }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.quiet) return null;
    return <div className="guard-note" role="status">Something in {this.props.name} went wrong. The rest of the museum is fine. <button className="link" onClick={() => this.setState({ failed: false })}>Try again</button></div>;
  }
}
