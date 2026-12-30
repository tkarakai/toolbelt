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
//
// Services (capability `services`): a consumer's calls go to fakes (`services` option), and a
// provider's services are called as ToolBelt calls them (`call`, `forget`):
//
//   const host = fakeHost(plugin, { services: { retrieval: { methods: { search: ({ query }) => hits } } } });
//   const answer = await provider.call("retrieval", "search", { query: "milk" }, { caller: { plugin: "ontrack" } });
//
// Change signals (capability `services.changes`): a provider's `ctx.services.notify` is recorded in
// `serviceNotifies`, and `serviceChange(service, change)` tells a consumer, as ToolBelt does.
//
// Language and region (capability `preferences`): hello carries `DEFAULT_PREFERENCES` (US English,
// UTC) or the `preferences` option, and `preferences(change)` changes them as Settings does.
// `shown(surface)` is a tree as the person reads it, typed values formatted by them:
//
//   const host = fakeHost(plugin, { preferences: { region: "HU" } });
//   await host.preferences({ region: "DE", currency: "EUR" });
//   expect(JSON.stringify(host.shown("screen:main"))).toContain("2.000,00 €");
import { definePlugin, ServiceCallError, type Context, type PluginDefinition } from "./index";
import { isRevertible, PERSON, PROTOCOL_VERSION, TAG_SEARCH_LIMITS, type TagCatalog, type TagSearchAnswer, type Declarations, type HostMessage, type InView, type Line, type Node, type Origin, type PageSidebar, type PluginMessage, type RecordChange, type RevertRecord, type ViewState, type Vocabularies, type VoiceStandbyState } from "../shared/protocol";
import { CAPABILITIES } from "../shared/package";
import { checkLines, checkRecords, offeredLines, serviceChangeProblem, validateMessage } from "../shared/validation";
import { checkEvent, payloadFor, undeclared } from "../shared/actions";
import { selectedOf } from "../shared/views";
import { declarationProblem, renderProblem } from "../shared/declared";
import type { FieldExpect } from "../shared/expect";
import type { ServiceCaller, ServiceChange, ServiceError, ServiceState } from "../shared/services";
import { DEFAULT_PREFERENCES, formatTree, preferencesOf, type Formatted, type Preferences } from "../shared/formats";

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
	navigations: { screen: string; select?: string; plugin?: string }[];
	movedOn: string[];
};

/** What a plugin sent a voice session (`fakeHost().voice(session)`). */
export type FakeVoice = { type: "audio"; clip: string; rate: number; last: boolean; pcm: Int16Array } | { type: "duck"; on: boolean } | { type: "flush" } | { type: "end" };

/** A view change the plugin refused (`view` with `refused`): the instance kept `view`. */
export type FakeRefusal = { surface: string; instance: string; view: ViewState; reason: string };

/**
 * A fake provider of a service a consumer uses. `methods` answer its calls (throw a
 * `ServiceCallError` to fail one with a code, any other error fails it as `failed`); a missing
 * method answers `unknown`. `state`: what the plugin is told after it's ready (default available);
 * while it isn't available, calls fail with its state, as ToolBelt fails them.
 */
export type FakeService = {
	methods?: Record<string, (params: unknown, caller: ServiceCaller) => unknown | Promise<unknown>>;
	state?: ServiceState;
};
/** A call the plugin made to a faked service (`serviceCalls`). */
export type FakeServiceCall = { service: string; method: string; params?: unknown };
/**
 * A change signal the plugin sent as a provider (`ctx.services.notify`, `serviceNotifies`).
 * `answering`: who called, when it was sent from a method answering one of the fake host's
 * `call`s: ToolBelt marks it `yours` for that consumer (until `LIMITS.serviceChangeYoursMs` after
 * the answer).
 */
export type FakeServiceNotify = { service: string; ids?: string[]; caller?: { plugin: string; repo?: string }; answering?: ServiceCaller };
/** A provider's answer to `call` or `forget`. */
export type FakeServiceAnswer = { ok: true; data?: unknown } | { ok: false; error: ServiceError };

/** The provider a fake service is offered by, unless its `state` says otherwise. */
const FAKE_PROVIDER = { id: "fake-provider", name: "Fake provider", version: "0.0.0", api: "1.0.0" };
/** Who calls a provider when a test doesn't say. */
const FAKE_CALLER: ServiceCaller = { plugin: "caller", name: "Caller", repo: "example/caller" };

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * In-memory transport using the production SDK; call close() to release the reader. `sandbox`
 * sets `ctx.sandbox` as `TOOLBELT_SANDBOX=1` would (default: the test process's environment).
 * `preferences`: the person's language and region preferences hello carries, over
 * `DEFAULT_PREFERENCES` (US English, UTC); null for a plugin whose manifest doesn't declare the
 * `preferences` capability, which ToolBelt tells nothing.
 */
export function fakeHost(def: PluginDefinition, options: { sandbox?: boolean; services?: Record<string, FakeService>; preferences?: Partial<Preferences> | null } = {}) {
	let prefs: Preferences = preferencesOf({ ...DEFAULT_PREFERENCES, ...options.preferences });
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
	/** The fake services a consumer calls, with what it's told about each. */
	const fakeServices = new Map(Object.entries(options.services ?? {}).map(([id, f]) => [id, { ...f, state: f.state ?? ({ state: "available", provider: FAKE_PROVIDER } as ServiceState) }]));
	const serviceCalls: FakeServiceCall[] = [];
	const serviceNotifies: FakeServiceNotify[] = [];
	/** Who made each `call` (by its id), to say whom a signal sent from it is for. */
	const callers = new Map<string, ServiceCaller>();
	/** Calls and forgets sent to a provider, waiting for its `service-result`. */
	const serviceAnswers = new Map<string, (answer: FakeServiceAnswer) => void>();
	/** Answers a consumer's call as ToolBelt would, from the fake services. */
	const answerCall = async (m: Extract<PluginMessage, { type: "service-call" }>) => {
		serviceCalls.push({ service: m.service, method: m.method, ...(m.params !== undefined ? { params: m.params } : {}) });
		const reply = (answer: FakeServiceAnswer) => send({ type: "service-result", id: m.id, ...answer } as HostMessage);
		const fake = fakeServices.get(m.service);
		if (!fake) return reply({ ok: false, error: { code: "unavailable", message: `No fake provides ${m.service}` } });
		if (fake.state.state !== "available") return reply({ ok: false, error: { code: fake.state.state, message: fake.state.reason } });
		const method = fake.methods && Object.hasOwn(fake.methods, m.method) ? fake.methods[m.method] : undefined;
		if (!method) return reply({ ok: false, error: { code: "unknown", message: `${m.service} has no method ${m.method}` } });
		try {
			const data = await method(m.params, { plugin: "test", name: "Test", repo: "local" });
			reply(data === undefined ? { ok: true } : { ok: true, data: JSON.parse(JSON.stringify(data)) });
		} catch (e) {
			const code = e instanceof ServiceCallError ? e.code : "failed";
			reply({ ok: false, error: { code, message: String((e as Error)?.message ?? e).slice(0, 1000) } });
		}
	};
	const previews = new Map<string, { resolve: (p: Preview) => void; reject: (reason: string) => void }>();
	const tagSearches = new Map<string, { resolve: (a: Extract<PluginMessage, { type: "tag-search" }>) => void; reject: (reason: string) => void }>();
	let ready = false;
	/** Whether the plugin was said hello to (and so started): `close()` stops only a started plugin. */
	let greeted = false;
	let closing: Promise<void> | undefined;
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
			const type = (m as { type?: unknown })?.type;
			const id = type === "preview" || type === "tag-search" ? String((m as { id?: unknown }).id) : null;
			if (id !== null) (type === "preview" ? previews : tagSearches).get(id)?.reject(reason);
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
		else if (m.type === "ready") {
			ready = true;
			// As ToolBelt tells a ready plugin whether it can call each service it uses.
			for (const [service, fake] of fakeServices) send({ type: "service-state", service, status: fake.state });
		} else if (m.type === "service-call") void answerCall(m);
		else if (m.type === "service-notify") {
			const answering = m.call !== undefined ? callers.get(m.call) : undefined;
			serviceNotifies.push({ service: m.service, ...(m.ids ? { ids: m.ids } : {}), ...(m.caller ? { caller: m.caller } : {}), ...(answering ? { answering } : {}) });
		}
		else if (m.type === "service-result") {
			serviceAnswers.get(m.id)?.(m.ok ? (m.data === undefined ? { ok: true } : { ok: true, data: m.data }) : { ok: false, error: m.error });
			serviceAnswers.delete(m.id);
		}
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
		} else if (m.type === "tag-search") {
			tagSearches.get(m.id)?.resolve(m);
			tagSearches.delete(m.id);
		}
	};
	/** Set while `close()` waits for the plugin's `stop`. */
	let stopped: (() => void) | undefined;
	// The plugin's `stop`, reporting when it has finished so `close()` can wait for it.
	const stop = async (ctx: Context) => {
		try {
			await def.stop?.(ctx);
		} finally {
			stopped?.();
		}
	};
	const context = definePlugin({ ...def, stop }, { input, write: receive, ...(options.sandbox !== undefined && { sandbox: options.sandbox }) });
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
			navigations: tagged.flatMap((m) => (m.type === "navigate" ? [{ screen: m.screen, ...(m.select !== undefined ? { select: m.select } : {}), ...(m.plugin !== undefined ? { plugin: m.plugin } : {}) }] : [])),
			movedOn: tagged.flatMap((m) => (m.type === "moveOn" ? [m.row] : [])),
		};
	};
	/** Sends a service message to a provider and waits for its answer. */
	const serviceAnswer = (id: string, what: string, message: HostMessage, timeout = 2000) =>
		new Promise<FakeServiceAnswer>((resolve, reject) => {
			const timer = setTimeout(() => {
				serviceAnswers.delete(id);
				reject(new Error(`no answer to ${what} in ${timeout} ms`));
			}, timeout);
			serviceAnswers.set(id, (a) => (clearTimeout(timer), resolve(a)));
			send(message);
		});
	const host = {
		messages,
		invalid,
		rejected,
		refusals,
		context,
		send,
		/** The calls the plugin made to fake services, in order. */
		serviceCalls,
		/** The change signals the plugin sent as a provider (`ctx.services.notify`), in order. */
		serviceNotifies,
		/**
		 * Stops the plugin as ToolBelt does, then releases the reader: once the plugin has been
		 * said hello to, it's sent `shutdown` after the events already sent, so its `stop` runs and
		 * clears its timers and reads before the next test. Resolves when `stop` has finished
		 * (or after 2 s if it doesn't); calling it again returns the same promise.
		 */
		close(): Promise<void> {
			return (closing ??= (async () => {
				if (greeted && !ended) {
					const done = new Promise<void>((resolve) => {
						const timer = setTimeout(resolve, 2000);
						stopped = () => (clearTimeout(timer), resolve());
					});
					send({ type: "shutdown" });
					await done;
				}
				ended = true;
				wake?.();
			})());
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
			greeted = true;
			const told = options.preferences !== null && capabilities.includes("preferences");
			send({ type: "hello", protocol: PROTOCOL_VERSION, capabilities, plugin: { id: "test" }, host: { name: "fake host", version: "0.0.0" }, ...(told ? { preferences: prefs } : {}) });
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
		/** The latest accepted tree of an instance as the person reads it: typed values formatted by the current preferences. */
		shown(surface: string, instance: string = PERSON): Formatted<Node> | undefined {
			const tree = trees.get(key(surface, instance));
			return tree && formatTree(tree, prefs);
		},
		/** The person's current preferences, as hello and `preferences` told them. */
		get currentPreferences(): Preferences {
			return prefs;
		},
		/**
		 * Changes the person's preferences as Settings → Language & region does, and lets the plugin
		 * render again: `ctx.preferences`, `onPreferences`. A plugin whose manifest doesn't declare the
		 * capability (`preferences: null`) isn't told, but `shown` follows.
		 */
		async preferences(change: Partial<Preferences>) {
			prefs = preferencesOf({ ...prefs, ...change });
			if (options.preferences !== null) send({ type: "preferences", preferences: prefs });
			await host.idle();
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
		 * The person paused typing `query` in a picker over catalog `catalog` (capability
		 * `ui.tag-search`): asks the plugin as ToolBelt does (`onTagSearch`) and returns what ToolBelt
		 * would show: the values the catalog details, each once, at most `TAG_SEARCH_LIMITS.values`,
		 * with the heading and note; null when it has nothing to add, or when ToolBelt wouldn't ask
		 * (the person's tree of `surface`, by default the open screen that shows the catalog, doesn't
		 * show it with `search: true`, or the query is shorter than `TAG_SEARCH_LIMITS.queryMin`). Throws when the
		 * answer isn't one the host takes, or doesn't come in `timeout` ms (default the host's 2 s).
		 */
		async tagSearch(catalog: string, query: string, options: { surface?: string; timeout?: number } = {}): Promise<TagSearchAnswer | null> {
			await host.idle();
			const catalogOf = (tree: Node | undefined): TagCatalog | undefined => {
				const catalogs = (tree as { tagCatalogs?: Record<string, TagCatalog> } | undefined)?.tagCatalogs;
				return catalogs && Object.hasOwn(catalogs, catalog) ? catalogs[catalog] : undefined;
			};
			const showing = [...trees].find(([k, tree]) => k.endsWith(`\n${PERSON}`) && catalogOf(tree))?.[0];
			const surface = options.surface ?? (showing ? showing.slice(0, showing.lastIndexOf("\n")) : "screen:main");
			const shown = () => catalogOf(trees.get(key(surface, PERSON)));
			const q = query.trim();
			if (shown()?.search !== true || q.length < TAG_SEARCH_LIMITS.queryMin || q.length > TAG_SEARCH_LIMITS.query) return null;
			const id = `t${++ids}`;
			const timeout = options.timeout ?? TAG_SEARCH_LIMITS.ms;
			const answer = new Promise<Extract<PluginMessage, { type: "tag-search" }>>((resolve, reject) => {
				const timer = setTimeout(() => (tagSearches.delete(id), reject(new Error(`no answer to the search of ${catalog} in ${timeout} ms`))), timeout);
				tagSearches.set(id, {
					resolve: (a) => (clearTimeout(timer), resolve(a)),
					reject: (reason) => (clearTimeout(timer), tagSearches.delete(id), reject(new Error(`the answer to the search of ${catalog} isn't one the host takes: ${reason}`))),
				});
			});
			send({ type: "tag-search", id, surface, instance: PERSON, catalog, query: q });
			const a = await answer;
			const details = shown()?.details;
			const values = [...new Set(a.values ?? [])].filter((v) => !!details && Object.hasOwn(details, v)).slice(0, TAG_SEARCH_LIMITS.values);
			return values.length || a.note ? { values, ...(a.label ? { label: a.label } : {}), ...(a.note ? { note: a.note } : {}) } : null;
		},
		/**
		 * Starts a voice session on a composer (`ui.voice`), as the host does when the person taps its
		 * microphone, and returns its id. The plugin's voice messages are in `voice(session)`.
		 */
		async voiceStart(surface: string, composer: string, options: { instance?: string; via?: "window" | "popover" | "remote"; device?: string; rate?: number; standby?: true; called?: true } = {}): Promise<string> {
			const session = `v${++ids}`;
			send({ type: "voice-start", session, surface, instance: options.instance ?? PERSON, composer, rate: options.rate ?? 16000, via: options.via ?? "window", ...(options.device ? { device: options.device } : {}), ...(options.standby ? { standby: true } : {}), ...(options.called ? { called: true } : {}) });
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
		/** Says whether ToolBelt listens for the plugin's call word (`ui.voice-standby`), or why not. */
		async voiceStandby(state: VoiceStandbyState, until?: number) {
			send({ type: "voice-standby-state", state, ...(until !== undefined ? { until } : {}) });
			await host.idle();
		},
		/** What the plugin asked to stand by for last; null: nothing, or it stopped. */
		get standby(): { surface: string; composer: string; label: string } | null {
			const last = messages.filter((m) => m.type === "voice-standby").at(-1);
			return last?.type === "voice-standby" && last.on ? { surface: last.surface, composer: last.composer, label: last.label } : null;
		},
		/** The standby sessions the plugin said its call word was heard in. */
		get calls(): string[] {
			return messages.flatMap((m) => (m.type === "voice-call" ? [m.session] : []));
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
		/**
		 * Says whether the plugin can call a service it uses now (`service-state`), as ToolBelt does
		 * when a provider starts or stops or the person allows or stops allowing it. Calls to the fake
		 * fail with this state while it isn't available.
		 */
		async serviceState(service: string, status: ServiceState) {
			const fake = fakeServices.get(service);
			if (fake) fake.state = status;
			else fakeServices.set(service, { state: status });
			send({ type: "service-state", service, status });
			await host.idle();
		},
		/**
		 * Says a provider's data changed (capability `services.changes`), as ToolBelt does for a
		 * consumer allowed to use `service`: `onServiceChange` hears `change` (`{ ids }` or
		 * `{ all: true }`, with `yours: true` when the consumer's own call made it). Throws for a change
		 * ToolBelt wouldn't send.
		 */
		async serviceChange(service: string, change: ServiceChange) {
			const message = { type: "service-change" as const, service, ...change };
			const problem = serviceChangeProblem(message);
			if (problem) throw new Error(`ToolBelt wouldn't send this change: ${problem}`);
			send(message);
			await host.idle();
		},
		/**
		 * Calls one of the plugin's services as ToolBelt does for a consumer, and waits for its answer.
		 * `caller` defaults to a plugin `caller` from `example/caller`.
		 */
		async call(service: string, method: string, params?: unknown, options: { caller?: Partial<ServiceCaller>; timeout?: number } = {}): Promise<FakeServiceAnswer> {
			const id = `s${++ids}`;
			const caller = { ...FAKE_CALLER, ...options.caller };
			callers.set(id, caller);
			return serviceAnswer(id, `${service}.${method}`, { type: "service-call", id, service, method, ...(params !== undefined ? { params } : {}), caller }, options.timeout);
		},
		/** Asks the plugin to delete what one of its services keeps for `caller`, as ToolBelt does, and waits for its answer. */
		async forget(service: string, caller: Partial<ServiceCaller> = {}, options: { timeout?: number } = {}): Promise<FakeServiceAnswer> {
			const id = `f${++ids}`;
			return serviceAnswer(id, `forgetting in ${service}`, { type: "service-forget", id, service, caller: { ...FAKE_CALLER, ...caller } }, options.timeout);
		},
		/**
		 * The page sidebar of an instance's latest tree (capability `ui.page-sidebar`), with
		 * `selected` as the host draws it: the item the tree names, else the first. Undefined when
		 * the page has none.
		 */
		sidebar(surface: string, instance: string = PERSON): (PageSidebar & { selected?: string }) | undefined {
			const tree = trees.get(key(surface, instance));
			const sb = tree?.type === "page" ? tree.sidebar : undefined;
			if (!sb) return undefined;
			const item = selectedOf(sb.items, sb.selected);
			return item ? { ...sb, selected: item.id } : sb;
		},
		/**
		 * Chooses an item of the page sidebar as the person (or, with `instance`, an agent's
		 * instance) does: a `sidebar-select` event, checked against the tree as the host checks it.
		 */
		async selectItem(surface: string, item: string, options: { instance?: string; origin?: Origin; agent?: string; timeout?: number } = {}): Promise<FakeResult> {
			const sb = sidebarOf(surface, options.instance);
			return checkedEvent(surface, "sidebar-select", payloadFor({ kind: "sidebar-select", sidebar: sb.id, item }), options);
		},
		/** Drops an item of a `reorder` page sidebar before `before` (null: at the end): a `sidebar-reorder` event, checked. */
		async reorderItem(surface: string, item: string, before: string | null, options: { instance?: string; origin?: Origin; agent?: string; timeout?: number } = {}): Promise<FakeResult> {
			const sb = sidebarOf(surface, options.instance);
			return checkedEvent(surface, "sidebar-reorder", payloadFor({ kind: "sidebar-reorder", sidebar: sb.id, item, before }), options);
		},
		/**
		 * Runs an action from an item's menu in the page sidebar (`{ sidebar, item }`), or with
		 * `item` null the sidebar's `add` (`{ sidebar }`), checked against the tree as the host
		 * checks it. `text`: for an action with `input`.
		 */
		async itemAction(surface: string, action: string, item: string | null, options: { instance?: string; origin?: Origin; agent?: string; timeout?: number; text?: string } = {}): Promise<FakeResult> {
			const sb = sidebarOf(surface, options.instance);
			return checkedEvent(surface, action, payloadFor({ kind: "action", action, sidebar: sb.id, ...(item !== null ? { item } : {}), ...(options.text !== undefined ? { text: options.text } : {}) }), options);
		},
		/** Waits until the plugin has handled what was sent and rendered. */
		async idle() {
			for (let i = 0; i < 5; i++) await settle();
		},
	};
	/** The page sidebar of an instance's latest tree; throws when there is none. */
	const sidebarOf = (surface: string, instance: string = PERSON): PageSidebar => {
		const tree = trees.get(key(surface, instance));
		const sb = tree?.type === "page" ? tree.sidebar : undefined;
		if (!sb) throw new Error(`${surface} (${instance}) shows no page sidebar`);
		return sb;
	};
	/** An event checked against the instance's latest tree as the host checks a person's event; throws with the host's refusal. */
	const checkedEvent = (surface: string, name: string, payload: unknown, options: { instance?: string; origin?: Origin; agent?: string; timeout?: number }) => {
		const tree = trees.get(key(surface, options.instance ?? PERSON));
		const checked = tree ? checkEvent(tree, name, payload, declarations.views[surface]) : { refused: "nothing is rendered" };
		if ("refused" in checked) throw new Error(`the host would refuse ${JSON.stringify(name)} on ${surface}: ${checked.refused}`);
		return host.event(surface, name, payload, options);
	};
	return host;
}
