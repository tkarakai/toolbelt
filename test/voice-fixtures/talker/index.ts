// Test plugin: a floating plugin whose composer takes voice (`ui.voice`). The first sample of each
// microphone chunk says what to do: 1 plays a clip, 2 ducks, 3 flushes, 4 ends the session,
// 5 exits, 6 floods voice messages past their budget. Played clips and stops come back as toasts.
import { definePlugin, type Node, type VoiceState } from "../../../src/sdk";

let session: string | null = null;
let state: VoiceState | undefined;
definePlugin({
	actions: { send: { effect: "write" }, heard: { effect: "view" } },
	render: {
		floating: (): Node => ({
			type: "floating",
			mode: "bar",
			children: [{ type: "composer", id: "ask", single: true, action: { id: "send", label: "Ask" }, voice: { state, ...(state ? { note: { text: "Not answered", action: { id: "heard", label: "That was me" } } } : {}) } }],
		}),
	},
	voice: {
		start(start, ctx) {
			session = start.session;
			state = "listening";
			ctx.toast(`start ${start.composer} ${start.rate} ${start.via}${start.device ? ` ${start.device}` : ""}`);
			ctx.invalidate();
		},
		audio(s, pcm, ctx) {
			if (s !== session) return;
			const op = pcm[0];
			if (op === 1) ctx.voice.play(s, "c1", new Int16Array(2400).fill(7), { rate: 24000, last: true });
			else if (op === 2) ctx.voice.duck(s, true);
			else if (op === 3) ctx.voice.flush(s);
			else if (op === 4) ctx.voice.end(s);
			else if (op === 5) process.exit(1);
			else if (op === 6) for (let i = 0; i < 150; i++) ctx.voice.duck(s, i % 2 === 0);
		},
		played(p, ctx) {
			ctx.toast(`played ${p.clip} ${p.outcome}`);
		},
		stop(s, reason, ctx) {
			if (s === session) session = null;
			state = undefined;
			ctx.toast(`stopped ${reason}`);
			ctx.invalidate();
		},
	},
});
