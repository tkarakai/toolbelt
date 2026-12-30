// Test plugin: stands by for a call word (`ui.voice-standby`). In a standby session, a first sample
// of 9 is its call word; in a conversation, a first sample of 4 ends it. What it hears comes back
// as toasts, and as a short chat to look at in the preview.
import { definePlugin, type Node, type VoiceState } from "../../../src/sdk";

const kinds = new Map<string, "standby" | "call" | "talk">();
let state: VoiceState | undefined;
definePlugin({
	actions: { send: { effect: "write" } },
	render: {
		floating: (): Node => ({
			type: "floating",
			mode: "panel",
			children: [
				{
					type: "conversation",
					id: "chat",
					messages: [
						{ role: "user", text: "What came before?" },
						{ role: "assistant", text: "An earlier answer." },
						{ role: "user", text: "How many tasks are due today?" },
						{ role: "assistant", text: "Three are due today:\n\n- Water the plants\n- Call the bank\n- Send the invoice" },
					],
				},
				{ type: "composer", id: "ask", action: { id: "send", label: "Ask" }, voice: { ...(state ? { state } : {}) } },
			],
		}),
	},
	start(ctx) {
		ctx.voice.standby({ surface: "floating", composer: "ask", label: "hey sleeper" });
	},
	voice: {
		standby(now, _until, ctx) {
			ctx.toast(`standby ${now}`);
		},
		start(start, ctx) {
			const kind = start.standby ? "standby" : start.called ? "call" : "talk";
			kinds.set(start.session, kind);
			if (kind !== "standby") state = "listening";
			ctx.toast(`start ${kind}`);
			ctx.invalidate();
		},
		audio(session, pcm, ctx) {
			const kind = kinds.get(session);
			if (kind === "standby" && pcm[0] === 9) ctx.voice.call(session);
			else if (kind !== "standby" && pcm[0] === 4) ctx.voice.end(session);
			else if (pcm[0]! > 1) ctx.toast(`${kind} ${pcm[0]}`);
		},
		stop(session, reason, ctx) {
			ctx.toast(`stopped ${kinds.get(session)} ${reason}`);
			if (kinds.get(session) !== "standby") state = undefined;
			kinds.delete(session);
			ctx.invalidate();
		},
	},
});
