// The standby microphone's helper (native/standby-mic.m) as the main process uses it: started when
// a plugin may listen, stopped when none does, started again if it ends by itself.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { StandbyFacts } from "../shared/standby";

export type StandbyMicEvents = {
	facts(facts: StandbyFacts): void;
	/** 60 ms of 16 kHz mono PCM16, base64. */
	audio(pcm: string): void;
	/** The microphone couldn't be opened. */
	failed(uid: string, status: number): void;
	/** The helper ended without being asked to. */
	gone(): void;
};
export interface StandbyMic {
	open(uid: string): void;
	close(): void;
	stop(): void;
}

/** The helper in the app bundle, or the one built beside the source (the preview, tests). */
export function standbyMicPath(resources?: string): string | null {
	const at = [...(resources ? [join(resources, "app/native/standby-mic")] : []), join(import.meta.dir, "../../build-native/standby-mic")];
	return at.find((p) => existsSync(p)) ?? null;
}

export function startStandbyMic(command: string[], on: StandbyMicEvents): StandbyMic {
	let stopped = false;
	const proc = Bun.spawn(command, { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
	const tell = (line: string) => {
		if (stopped) return;
		try {
			proc.stdin.write(`${line}\n`);
			void proc.stdin.flush();
		} catch {}
	};
	void (async () => {
		const text = new TextDecoder();
		let rest = "";
		for await (const part of proc.stdout) {
			const lines = (rest + text.decode(part, { stream: true })).split("\n");
			rest = lines.pop()!;
			for (const line of lines) {
				if (stopped) return;
				try {
					const m = JSON.parse(line);
					if (typeof m.pcm === "string") on.audio(m.pcm);
					else if (m.facts) on.facts(m.facts);
					else if (typeof m.failed === "string") on.failed(m.failed, Number(m.status));
				} catch (error) {
					console.error("standby microphone:", error);
				}
			}
		}
	})().catch(() => {});
	void proc.exited.then(() => !stopped && ((stopped = true), on.gone()));
	return {
		open: (uid) => tell(`open ${uid}`),
		close: () => tell("close"),
		stop() {
			if (stopped) return;
			stopped = true;
			proc.kill();
		},
	};
}
