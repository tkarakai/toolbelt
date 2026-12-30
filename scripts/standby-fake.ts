// A pretend standby microphone for the browser preview (scripts/preview.ts): the real one belongs to
// the app. It's silent until audio is posted to it.
import type { StandbyMic, StandbyMicEvents } from "../src/bun/standby-mic";
import type { StandbyFacts } from "../src/shared/standby";

/** 60 ms of 16 kHz PCM16, as the helper sends it. */
const FRAME = 1920;

export function fakeStandbyMic() {
	let facts: StandbyFacts = { lid: false, battery: false, locked: false, permission: "allowed", users: [], inputs: [{ uid: "preview", name: "Pretend microphone", transport: "bltn" }] };
	let events: StandbyMicEvents | null = null;
	let open = false;
	let queue: Buffer[] = [];
	// Never exact zeros: those mean a microphone macOS withholds.
	const quiet = Buffer.alloc(FRAME, Buffer.from([1, 0, 255, 255]));
	setInterval(() => {
		if (!open) return;
		events?.audio((queue.shift() ?? quiet).toString("base64"));
	}, 60).unref?.();
	return {
		start(on: StandbyMicEvents): StandbyMic {
			events = on;
			queueMicrotask(() => on.facts(facts));
			return { open: () => void (open = true), close: () => void (open = false), stop: () => void ((open = false), (events = null)) };
		},
		/** Plays audio into the microphone in real time; false: it isn't open. */
		async hear(pcm: Buffer): Promise<boolean> {
			if (!open) return false;
			for (let at = 0; at + FRAME <= pcm.length; at += FRAME) queue.push(pcm.subarray(at, at + FRAME));
			while (queue.length && open) await Bun.sleep(30);
			queue = [];
			return true;
		},
		see(q: URLSearchParams) {
			const flag = (name: "lid" | "battery" | "locked") => (q.has(name) ? { [name]: q.get(name) !== "0" } : {});
			facts = {
				...facts,
				...flag("lid"),
				...flag("battery"),
				...flag("locked"),
				...(q.has("permission") ? { permission: q.get("permission") as StandbyFacts["permission"] } : {}),
				...(q.has("app") ? { users: [q.get("app")!].filter(Boolean) } : {}),
			};
			events?.facts(facts);
		},
	};
}
