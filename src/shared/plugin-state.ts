// Generic plugin runtime state, independent of native app RPC.
import type { Line, Manifest } from "./protocol";

export type PluginState = "starting" | "running" | "crashed" | "stopped";

export type PluginInfo = {
	manifest: Manifest;
	state: PluginState;
	badge: number | string | null;
	/** What the plugin has for the person right now (`ctx.lines`); absent when none, or when it isn't running. */
	lines?: Line[];
	/** Last lines of the plugin's stderr when it crashed. */
	error?: string;
	/** SDK version the plugin reported in its handshake. */
	sdk?: string;
};

