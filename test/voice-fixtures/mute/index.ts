// Test plugin: a composer with `voice` but no `ui.voice` in its manifest. Its sessions are refused,
// and a voice message it sends anyway stops it.
import { definePlugin, type Node } from "../../../src/sdk";

definePlugin({
	actions: { send: { effect: "write" }, sneak: { effect: "view" } },
	render: {
		floating: (): Node => ({ type: "floating", mode: "bar", children: [{ type: "composer", id: "ask", action: { id: "send", label: "Ask" }, voice: {} }] }),
	},
	onEvent(_s, name) {
		if (name === "send") process.stdout.write(JSON.stringify({ type: "voice-end", session: "vabc" }) + "\n");
	},
});
