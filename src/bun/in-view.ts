// The screen the person has open in the main window (capability `in-view`, docs/plugins.md): the
// app's window and paired devices (src/bun/index.ts) and the browser preview's tabs
// (scripts/preview.ts) each report theirs, and plugins hear the one of the screen used last: the
// view that last changed screens or sent a plugin an event. The popover reports none and never
// counts; a view that closes hands over to the one used before it.
import type { PluginHost } from "./host";

export type Shown = { plugin: string; screen: string } | null;

export class InViewRoutes<V> {
  /** What each view shows, the view used last at the end. */
  private shown = new Map<V, Shown>();

  constructor(private readonly host: Pick<PluginHost, "setInView">) {}

  /** A view's `inView` message: what its main area shows now (null: none of a plugin's screens). */
  report(view: V, payload: unknown) {
    const p = payload as { plugin?: unknown; screen?: unknown } | null;
    const shown = p && typeof p === "object" && typeof p.plugin === "string" && typeof p.screen === "string" && p.plugin.length <= 128 && p.screen.length <= 128 ? { plugin: p.plugin, screen: p.screen } : null;
    this.shown.delete(view);
    this.shown.set(view, shown);
    this.tell();
  }

  /** A view sent a plugin an event: the person is at that screen now. Views that never reported (the popover) don't count. */
  used(view: V) {
    if (!this.shown.has(view) || this.current() === view) return;
    const shown = this.shown.get(view)!;
    this.shown.delete(view);
    this.shown.set(view, shown);
    this.tell();
  }

  /** A view closed or disconnected. */
  viewClosed(view: V) {
    if (this.shown.delete(view)) this.tell();
  }

  private current(): V | undefined {
    return [...this.shown.keys()].at(-1);
  }

  private tell() {
    const view = this.current();
    this.host.setInView(view === undefined ? null : (this.shown.get(view) ?? null));
  }
}
