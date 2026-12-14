// A fake host for plugin tests (`@toolbelt/sdk/testing`): the production SDK over an in-memory
// transport, with the host's checks. Every plugin message is validated as the host validates it,
// and a render that uses an action or form id the plugin didn't declare is recorded in `rejected`,
// as the host would reject it. For a plugin in declared mode (`declarePlugin`), so is a render that
// doesn't match its declaration, and a declaration that doesn't hold together is in `invalid`.
//
//   const host = fakeHost(plugin);
//   await host.hello();
//   await host.open("screen:main");
//   const r = await host.event("screen:main", "done", { rowId: "1" });
//   expect(r).toMatchObject({ handled: true });
//   expect(r.toasts[0].text).toBe("Done");
//   const p = await host.preview("screen:main", "done", { rowId: "1" }, { instance: "agent:a:main" });
//   expect(p.text).toContain("Marks");
//   expect(r.records).toEqual([{ row: "1", field: "Status", from: "Open", to: "Done", revert: { status: "open" } }]);
//   const back = await host.revert({ row: "1", name: "done", revert: { status: "open" } });
//   expect(back).toMatchObject({ handled: true });
import { definePlugin, type PluginDefinition } from "./index";
import { isRevertible, PERSON, PROTOCOL_VERSION, type Declarations, type HostMessage, type InView, type Line, type Node, type Origin, type PluginMessage, type RecordChange, type RevertRecord, type ViewState, type Vocabularies } from "../shared/protocol";
import { CAPABILITIES } from "../shared/package";
import { checkLines, checkRecords, offeredLines, validateMessage } from "../shared/validation";
import { undeclared } from "../shared/actions";
import { declarationProblem, renderProblem } from "../shared/declared";
import type { FieldExpect } from "../shared/expect";

type Result = Extract<PluginMessage, { type: "result" }>;
type Preview = Extract<PluginMessage, { type: "preview" }>;

/** A preview's answer: prose and marks, `unavailable` with a reason, or neither (no preview). */
export type FakePreview = Omit<Preview, "type" | "id">;
type Tagged = Extract<PluginMessage, { type: "toast" | "clipboard" | "navigate" | "moveOn" }>;

/**
 * An event's (or a revert's) answer, with the toasts, clipboard text, navigation and rows moved on from (`moveOn`) the plugin
 * tagged with it, and the records it carried as the host keeps them (`ctx.recorded`, checked;
 * none when it wasn't handled).
 */
export type FakeResult = Omit<Result, "records"> & {
	records: RecordChange[];
	toasts: Extract<PluginMessage, { type: "toast" }>[];
	clipboard: string[];
	navigations: { screen: string; select?: string }[];
	movedOn: string[];
};

/** What a plugin sent a voice session (`fakeHost().voice(session)`). */
export type FakeVoice = { type: "audio"; clip: string; rate: number; last: boolean; pcm: Int16Array } | { type: "duck"; on: boolean } | { type: "flush" } | { type: "end" };

/** A view change the plugin refused (`view` with `refused`): the instance kept `view`. */
export type FakeRefusal = { surface: string; instance: string; view: ViewState; reason: string };

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * In-memory transport using the production SDK; call close() to release the reader. `sandbox`
 * sets `ctx.sandbox` as `TOOLBELT_SANDBOX=1` would (default: the test process's environment).
 */
export function fakeHost(def: PluginDefinition, options: { sandbox?: boolean } = {}) {
	const messages: PluginMessage[] = [];
	/** Messages that failed the host's validation, with why. */
	const invalid: { message: unknown; reason: string }[] = [];
	/** Renders the host would reject (an undeclared action or form id), with why. */
	const rejected: { surface: string; instance: string; reason: string }[] = [];
	const refusals: FakeRefusal[] = [];
	const trees = new Map<string, Node>();
	let sentLines: Line[] = [];
	let declarations: Declarations = { views: {}, actions: {}, forms: {} };
	/** Declared mode: the vocabularies the plugin last sent. */
	let vocabularies: Vocabularies = {};
	const declare = (d: Declarations, m: unknown) => {
		declarations = d;
		// As the host fails a plugin whose declaration doesn't hold together (its manifest's screens aren't known here).
		const problem = d.surfaces ? declarationProblem(d, Object.keys(d.surfaces).filter((s) => s.startsWith("screen:")).map((s) => s.slice("screen:".length))) : null;
		if (problem) invalid.push({ message: m, reason: `Invalid declaration: ${problem}` });
	};
	const waiting = new Map<string, (r: Result) => void>();
	const previews = new Map<string, { resolve: (p: Preview) => void; reject: (reason: string) => void }>();
	let ready = false;
	let wake: (() => void) | undefined;
	let ended = false;
	const queue: HostMessage[] = [];
	const input: AsyncIterable<Uint8Array> = {
		async *[Symbol.asyncIterator]() {
			while (!ended) {
				if (!queue.length) await new Promise<void>((r) => (wake = r));
				wake = undefined;
				while (queue.length) yield new TextEncoder().encode(JSON.stringify(queue.shift()) + "\n");
			}
		},
	};
	const key = (surface: string, instance: string) => `${surface}\n${instance}`;
	const receive = (line: string) => {
		const m = JSON.parse(line) as PluginMessage;
		messages.push(m);
		try {
			validateMessage(m);
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			invalid.push({ message: m, reason });
			const id = (m as { type?: unknown; id?: unknown })?.type === "preview" ? String((m as { id?: unknown }).id) : null;
			if (id !== null) previews.get(id)?.reject(reason);
			return;
		}
		if (m.type === "lines") {
			const checked = checkLines(m.lines);
			for (const reason of checked.problems) invalid.push({ message: m, reason: `a line the host drops: ${reason}` });
			sentLines = checked.lines;
		}
		if (m.type === "hello") declare(m.declarations, m);
		else if (m.type === "declarations") declare(m.declarations, m);
		else if (m.type === "vocabularies") vocabularies = m.vocabularies;
		else if (m.type === "ready") ready = true;
		else if (m.type === "render") {
			const mismatch = () => {
				const problem = renderProblem(m.tree, m.surface, declarations, vocabularies);
				return problem ? `doesn't match the declaration: ${problem}` : null;
			};
			const reason = undeclared(m.tree, { actions: declarations.actions, forms: declarations.forms, view: declarations.views[m.surface] }) ?? mismatch();
			if (reason) rejected.push({ surface: m.surface, instance: m.instance, reason });
			else trees.set(key(m.surface, m.instance), m.tree);
		} else if (m.type === "view" && m.refused !== undefined) refusals.push({ surface: m.surface, instance: m.instance, view: m.view, reason: m.refused });
		else if (m.type === "result") {
			waiting.get(m.id)?.(m);
			waiting.delete(m.id);
		} else if (m.type === "preview") {
			previews.get(m.id)?.resolve(m);
			previews.delete(m.id);
		}
	};
	const context = definePlugin(def, { input, write: receive, ...(options.sandbox !== undefined && { sandbox: options.sandbox }) });
	const send = (message: HostMessage) => {
		queue.push(message);
		wake?.();
	};
	let ids = 0;
	/** Sends a message answered by a result (an event or a revert) and waits for it, with what the plugin tagged with it. */
	const answered = async (id: string, what: string, message: HostMessage, timeout = 2000): Promise<FakeResult> => {
		const from = messages.length;
		const answer = new Promise<Result>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(`no result for ${what} in ${timeout} ms`)), timeout);
			waiting.set(id, (r) => (clearTimeout(timer), resolve(r)));
		});
		send(message);
		const { records: raw, ...r } = await answer;
		await host.idle();
		const tagged = messages.slice(from).filter((m): m is Tagged => (m.type === "toast" || m.type === "clipboard" || m.type === "navigate" || m.type === "moveOn") && m.event === id);
		const checked = r.handled ? checkRecords(raw) : { records: [], problems: [] };
		for (const reason of checked.problems) invalid.push({ message: { type: "result", id, records: raw }, reason: `a record the host drops: ${reason}` });
		return {
			...r,
			records: checked.records,
			toasts: tagged.filter((m) => m.type === "toast"),
			clipboard: tagged.flatMap((m) => (m.type === "clipboard" ? [m.text] : [])),
			navigations: tagged.flatMap((m) => (m.type === "navigate" ? [{ screen: m.screen, ...(m.select !== undefined ? { select: m.select } : {}) }] : [])),
			movedOn: tagged.flatMap((m) => (m.type === "moveOn" ? [m.row] : [])),
		};
	};
	const host = {
		messages,
		invalid,
		rejected,
		refusals,
		context,
		send,
		close() {
			ended = true;
			wake?.();
		},
		/** The plugin's current declarations (hello, then `declarations` messages). */
		get declarations() {
			return declarations;
		},
		/** Declared mode: the vocabularies the plugin last sent (`vocabularies` message). */
		get vocabularies() {
			return vocabularies;
		},
		/** How the host would snapshot the plugin's data (`history` in its declarations; undefined: the defaults). */
		get history() {
			return declarations.history;
		},
		/** Says hello with these capabilities (all of this SDK's by default) and waits until the plugin is ready. */
		async hello(capabilities: string[] = [...CAPABILITIES]) {
			send({ type: "hello", protocol: PROTOCOL_VERSION, capabilities, plugin: { id: "test" }, host: { name: "fake host", version: "0.0.0" } });
			for (let i = 0; i < 500 && !ready; i++) await settle();
			if (!ready) throw new Error("the plugin didn't become ready");
		},
		/** Opens an instance (the person's by default), optionally with a view, and lets it render. */
		async open(surface: string, instance: string = PERSON, view?: ViewState) {
			send({ type: "open", surface, instance, ...(view ? { view } : {}) });
			await host.idle();
		},
		async closeInstance(surface: string, instance: string = PERSON) {
			send({ type: "close", surface, instance });
			await host.idle();
		},
		/** Sets an instance's view, as the host does for an agent or the person's Restore. */
		async setView(surface: string, instance: string, view: ViewState) {
			send({ type: "view", surface, instance, view });
			await host.idle();
		},
		/**
		 * Asks an instance for these rows' `lazyPane` drawers (table id → row ids), as ToolBelt does
		 * for the rows a screen has selected or an agent reads (capability `ui.lazy-panes`), and lets
		 * it render. Each call replaces the last; `{}` asks for none.
		 */
		async panes(surface: string, rows: Record<string, string[]>, instance: string = PERSON) {
			send({ type: "panes", surface, instance, rows });
			await host.idle();
		},
		/**
		 * Says which screen the person has open in the main window (capability `in-view`), as the host
		 * does for a plugin that declares it: `ctx.inView` and `onInView`. Null: none of a plugin's
		 * screens. `name` and `title` default to the ids.
		 */
		async inView(view: (Pick<InView, "plugin" | "screen"> & Partial<InView>) | null) {
			send({ type: "in-view", view: view && { name: view.plugin, title: view.screen, ...view } });
			await host.idle();
		},
		/**
		 * The plugin's lines (`ctx.lines`) as people see them: the ones that fit, without buttons whose
		 * action isn't declared or is `destructive`. Lines the host drops are in `invalid`.
		 */
		get lines(): Line[] {
			return offeredLines(sentLines, declarations.actions).lines;
		},
		/**
		 * Presses a line's button, as the person does in the popover: the event `action` with surface
		 * "lines" and the line's id as `rowId`. It throws when no line offers that button.
		 */
		async line(id: string, action: string, options: { timeout?: number } = {}): Promise<FakeResult> {
			if (!host.lines.find((l) => l.id === id)?.actions?.some((a) => a.id === action)) throw new Error(`no line ${JSON.stringify(id)} offers ${JSON.stringify(action)}`);
			return host.event("lines", action, { rowId: id }, options);
		},
		/** The latest accepted tree of an instance. */
		tree(surface: string, instance: string = PERSON): Node | undefined {
			return trees.get(key(surface, instance));
		},
		/**
		 * Sends an event and waits for its result (at most `timeout` ms), with what the plugin tagged
		 * with it. `origin: "agent"` needs an `agent` client name, as the host sends it. `expect`
		 * (an agent's `field` event): what the change was made from, as the host sends it with
		 * `agent.field-expect`; the SDK answers a `conflict` when the field no longer holds it.
		 */
		async event(surface: string, name: string, payload?: unknown, options: { instance?: string; origin?: Origin; agent?: string; timeout?: number; expect?: FieldExpect } = {}): Promise<FakeResult> {
			const id = `e${++ids}`;
			const origin = options.origin ?? "person";
			return answered(
				id,
				name,
				{
					type: "event",
					id,
					surface,
					instance: options.instance ?? PERSON,
					name,
					...(payload !== undefined ? { payload } : {}),
					origin,
					...(origin === "agent" ? { agent: options.agent ?? "test agent" } : {}),
					...(options.expect ? { expect: options.expect } : {}),
				},
				options.timeout,
			);
		},
		/**
		 * Asks the plugin to put back a record, as the host does when the person reverts it
		 * (`onRevert`), and waits for the result: handled (with the records the revert made), not
		 * handled with the refusal in `error` (`InvalidInput`), or handled with an error. The record
		 * needs `row`, `name` (the action) and `revert`; the rest defaults (`kind` "change",
		 * `surface` "screen:main", `seq` 1, `at` now). It doesn't check that `name` declares
		 * `revertible: true`: `revertible(name)` does.
		 */
		async revert(record: Pick<RevertRecord, "row" | "name" | "revert"> & Partial<RevertRecord>, options: { timeout?: number } = {}): Promise<FakeResult> {
			const id = `r${++ids}`;
			const full: RevertRecord = { kind: "change", surface: "screen:main", seq: 1, at: Date.now(), ...record };
			return answered(id, `the revert of ${record.name}`, { type: "revert", id, record: full, origin: "person" }, options.timeout);
		},
		/** Whether the host would offer reverting an action's records: it's declared `revertible: true` (or the older `revert: true`). */
		revertible(action: string): boolean {
			return Object.hasOwn(declarations.actions, action) && isRevertible(declarations.actions[action]);
		},
		/**
		 * Asks the plugin to describe an agent event (an action declared `preview: true`), as the host
		 * does before asking the person, and returns its answer. It throws when the answer isn't one
		 * the host takes (over the limits), or when the plugin sent anything else while describing
		 * (a render, toast, badge, clipboard text, navigation, declarations or a secret write):
		 * previews must not change anything. Compare the plugin's own state before and after too.
		 */
		async preview(surface: string, name: string, payload?: unknown, options: { instance?: string; agent?: string; timeout?: number } = {}): Promise<FakePreview> {
			await host.idle();
			const id = `p${++ids}`;
			const from = messages.length;
			const answer = new Promise<Preview>((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error(`no preview of ${name} in ${options.timeout ?? 2000} ms`)), options.timeout ?? 2000);
				previews.set(id, {
					resolve: (p) => (clearTimeout(timer), resolve(p)),
					reject: (reason) => (clearTimeout(timer), previews.delete(id), reject(new Error(`the preview of ${name} isn't one the host takes: ${reason}`))),
				});
			});
			send({ type: "preview", id, surface, instance: options.instance ?? "agent:test", name, ...(payload !== undefined ? { payload } : {}), origin: "agent", agent: options.agent ?? "test agent" });
			const p = await answer;
			await host.idle();
			// Reading a secret is fine; anything else the plugin sends would be an effect.
			const other = messages.slice(from).filter((m) => !(m.type === "preview" && m.id === id) && !(m.type === "secret" && (m.op === "get" || m.op === "has")));
			if (other.length) throw new Error(`the plugin sent ${other.map((m) => m.type).join(", ")} while describing ${name}: previews must not change anything`);
			const { type: _t, id: _i, ...rest } = p;
			return rest;
		},
		/**
		 * Starts a voice session on a composer (`ui.voice`), as the host does when the person taps its
		 * microphone, and returns its id. The plugin's voice messages are in `voice(session)`.
		 */
		async voiceStart(surface: string, composer: string, options: { instance?: string; via?: "window" | "popover" | "remote"; device?: string; rate?: number } = {}): Promise<string> {
			const session = `v${++ids}`;
			send({ type: "voice-start", session, surface, instance: options.instance ?? PERSON, composer, rate: options.rate ?? 16000, via: options.via ?? "window", ...(options.device ? { device: options.device } : {}) });
			await host.idle();
			return session;
		},
		/** Sends microphone audio (mono PCM16) to a session. */
		voiceAudio(session: string, pcm: Int16Array) {
			send({ type: "voice-audio", session, pcm: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64") });
		},
		/** Reports a clip as played or cut short, as the host does once the device has. */
		voicePlayed(session: string, clip: string, outcome: "played" | "stopped" = "played", times: { startedAt?: number; endedAt?: number } = {}) {
			send({ type: "voice-played", session, clip, outcome, ...(times.startedAt !== undefined ? { startedAt: times.startedAt } : {}), endedAt: times.endedAt ?? Date.now() });
		},
		/** Mutes or unmutes a session's microphone, as the person's Mute button does. */
		async voiceMute(session: string, on: boolean) {
			send({ type: "voice-mute", session, on });
			await host.idle();
		},
		/** Ends a session on the host's side (the person tapped End, or their device went away). */
		async voiceStop(session: string, reason: "person" | "lost" = "person") {
			send({ type: "voice-stop", session, reason });
			await host.idle();
		},
		/** What the plugin sent a voice session: audio (decoded), ducking, flushes and its end. */
		voice(session: string): FakeVoice[] {
			return messages.flatMap((m): FakeVoice[] => {
				if (m.type === "voice-audio" && m.session === session) {
					const b = Buffer.from(m.pcm, "base64");
					const pcm = new Int16Array(b.byteLength >> 1);
					new Uint8Array(pcm.buffer).set(b.subarray(0, pcm.byteLength));
					return [{ type: "audio" as const, clip: m.clip, rate: m.rate, last: !!m.last, pcm }];
				}
				if (m.type === "voice-duck" && m.session === session) return [{ type: "duck" as const, on: m.on }];
				if (m.type === "voice-flush" && m.session === session) return [{ type: "flush" as const }];
				if (m.type === "voice-end" && m.session === session) return [{ type: "end" as const }];
				return [];
			});
		},
		/** Waits until the plugin has handled what was sent and rendered. */
		async idle() {
			for (let i = 0; i < 5; i++) await settle();
		},
	};
	return host;
}
