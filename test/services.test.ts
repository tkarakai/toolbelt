// Plugin services (capability `services`): the manifest and protocol contract, the person's
// permissions (src/bun/service-grants.ts), the broker (src/bun/services.ts) over fake endpoints and
// over real plugin processes, and the SDK over the fake host.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost } from "../src/bun/host";
import { atomicJSON, readRegistry, type Installed, type PackageManager, type Registry } from "../src/bun/packages";
import { PluginManagerService } from "../src/bun/plugin-manager-service";
import { FORGET_ATTEMPTS, ServiceGrants } from "../src/bun/service-grants";
import { ServiceBroker, type ServiceEndpoint } from "../src/bun/services";
import { LIMITS, parsePackageManifest } from "../src/shared/package";
import { parseManifest, type HostMessage, type Manifest } from "../src/shared/protocol";
import { apiServes, servicesProblem, type ServiceState } from "../src/shared/services";
import { serviceChangeProblem, validateMessage } from "../src/shared/validation";
import { ServiceCallError, definePlugin } from "../src/sdk/index";
import { fakeHost } from "../src/sdk/testing";

async function until<T>(check: () => T | undefined | false, ms = 5000): Promise<T> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const v = check();
		if (v) return v;
		await Bun.sleep(10);
	}
	throw new Error("timed out");
}

const base = {
	version: "1.0.0",
	protocol: 3,
	entry: "index.ts",
	agent: { access: "read" },
	screens: [{ id: "main", title: "Main", default: true }],
};

describe("contract", () => {
	test("a provider's API serves consumers of the same major and at most its minor", () => {
		expect(apiServes("1.4.2", "1.4")).toBe(true);
		expect(apiServes("1.4.2", "1")).toBe(true);
		expect(apiServes("1.4.2", "1.5")).toBe(false);
		expect(apiServes("2.0.0", "1.0")).toBe(false);
		expect(apiServes("0.3.0", "0.2")).toBe(true);
		expect(apiServes("bad", "1")).toBe(false);
		expect(apiServes("1.0.0", "1.0.0")).toBe(false);
	});

	test("the manifest's services hold together", () => {
		expect(servicesProblem(undefined)).toBeNull();
		expect(servicesProblem({ provides: [{ id: "retrieval", api: "1.0.0", title: "Find by meaning" }], uses: [{ id: "retrieval", api: "1.0", purpose: "Search tasks" }] })).toBeNull();
		expect(servicesProblem([])).toContain("object");
		expect(servicesProblem({ offers: [] })).toContain("only provides and uses");
		expect(servicesProblem({ provides: [{ id: "Retrieval", api: "1.0.0", title: "x" }] })).toContain("lowercase");
		expect(servicesProblem({ provides: [{ id: "r", api: "1.0", title: "x" }] })).toContain("MAJOR.MINOR.PATCH");
		expect(servicesProblem({ provides: [{ id: "r", api: "1.0.0" }] })).toContain("title");
		expect(servicesProblem({ provides: [{ id: "r", api: "1.0.0", title: "x", description: "y".repeat(301) }] })).toContain("description");
		expect(servicesProblem({ uses: [{ id: "r", api: "1.0.0", purpose: "x" }] })).toContain("MAJOR.MINOR");
		expect(servicesProblem({ uses: [{ id: "r", api: "1" }] })).toContain("purpose");
		expect(servicesProblem({ uses: [{ id: "r", api: "1", purpose: "x" }, { id: "r", api: "1", purpose: "y" }] })).toContain("twice");
		expect(servicesProblem({ uses: Array.from({ length: 17 }, (_, i) => ({ id: `s${i}`, api: "1", purpose: "x" })) })).toContain("at most 16");
		expect(() => parseManifest({ id: "p", name: "P", ...base, services: { uses: [{ id: "r", api: "x", purpose: "y" }] } })).toThrow("MAJOR.MINOR");
	});

	test("a package that provides or uses services declares the capability", () => {
		const manifest = (capabilities: string[]) => ({
			id: "p",
			name: "P",
			...base,
			formatVersion: 1,
			repo: "owner/p",
			requires: { host: ">=0.1.0", bun: ">=1.3.0", platforms: ["portable"] },
			data: { schema: 1 },
			capabilities: { required: ["ui.core", ...capabilities], optional: [] },
			services: { uses: [{ id: "retrieval", api: "1.0", purpose: "Search tasks" }] },
		});
		expect(() => parsePackageManifest(manifest([]))).toThrow("services requires the services capability");
		expect(parsePackageManifest(manifest(["services"])).services?.uses?.[0]?.id).toBe("retrieval");
		// Change signals ride on services.
		expect(() => parsePackageManifest({ ...manifest(["services.changes"]), services: undefined })).toThrow("services.changes requires the services capability");
		expect(parsePackageManifest(manifest(["services", "services.changes"])).capabilities.required).toContain("services.changes");
	});

	test("service messages are validated, with params and answers within the limit", () => {
		validateMessage({ type: "service-call", id: "c1", service: "retrieval", method: "search", params: { query: "milk" } });
		validateMessage({ type: "service-result", id: "c1", ok: true, data: [1] });
		validateMessage({ type: "service-result", id: "c1", ok: false, error: { code: "invalid", message: "No query" } });
		expect(() => validateMessage({ type: "service-call", id: "c 1", service: "retrieval", method: "search" })).toThrow("message.id");
		expect(() => validateMessage({ type: "service-call", id: "c1", service: "Retrieval", method: "search" })).toThrow("message.service");
		expect(() => validateMessage({ type: "service-call", id: "c1", service: "retrieval", method: "9" })).toThrow("message.method");
		expect(() => validateMessage({ type: "service-call", id: "c1", service: "r", method: "m", params: "x".repeat(LIMITS.serviceBytes) })).toThrow("over the");
		expect(() => validateMessage({ type: "service-result", id: "c1", ok: false, error: { code: "nope", message: "x" } })).toThrow("message.error.code");
		expect(() => validateMessage({ type: "service-result", id: "c1", ok: "yes" })).toThrow();
	});
});

describe("permissions", () => {
	const file = () => join(mkdtempSync(join(tmpdir(), "toolbelt-services-")), "services.json");
	const ontrack = { id: "ontrack", repo: "owner/ontrack" };
	const retrieval = { id: "retrieval", repo: "owner/retrieval" };

	test("are kept owner-only, bound to both publishers, and survive a restart", () => {
		const path = file();
		const grants = new ServiceGrants(path, () => 5);
		grants.allow("retrieval", ontrack, retrieval);
		expect(statSync(path).mode & 0o777).toBe(0o600);
		const again = new ServiceGrants(path);
		expect(again.providerFor("retrieval", { id: "ontrack", repo: "Owner/OnTrack" })).toEqual(retrieval);
		// The same id from another repository doesn't inherit it.
		expect(again.providerFor("retrieval", { id: "ontrack", repo: "someone/ontrack" })).toBeNull();
		expect(again.list()).toEqual([{ service: "retrieval", consumer: ontrack, provider: retrieval, at: 5 }]);
		// One provider per consumer and service: a new one replaces it.
		const other = { id: "other", repo: "o/other" };
		expect(again.allow("retrieval", ontrack, other)?.provider).toEqual(retrieval);
		expect(again.providerFor("retrieval", ontrack)).toEqual(other);
		expect(again.revoke("retrieval", ontrack)?.provider).toEqual(other);
		expect(again.revoke("retrieval", ontrack)).toBeNull();
	});

	test("an unreadable file keeps nothing and says so", () => {
		const path = file();
		writeFileSync(path, "{nope");
		expect(new ServiceGrants(path).list()).toEqual([]);
		writeFileSync(path, JSON.stringify({ version: 1, grants: [{ service: "x" }, { service: "r", consumer: ontrack, provider: retrieval, at: 1 }], forgets: [] }));
		expect(new ServiceGrants(path).list()).toHaveLength(1);
	});

	test("stopping a use or moving it to another provider can ask the one it leaves to forget the caller, in one write", () => {
		const path = file();
		const grants = new ServiceGrants(path);
		const finder = { id: "finder", repo: "owner/finder" };
		const caller = { plugin: "ontrack", name: "OnTrack", repo: "owner/ontrack" };
		let writes = 0;
		grants.subscribe(() => writes++);
		grants.allow("retrieval", ontrack, retrieval, caller);
		expect(grants.owed(retrieval)).toEqual([]); // nothing was replaced
		// Moving without a deletion keeps what the provider it leaves has.
		grants.allow("retrieval", ontrack, finder);
		expect(grants.owed(retrieval)).toEqual([]);
		// Moving with one: only the provider it leaves owes it, saved with the move.
		writes = 0;
		expect(grants.allow("retrieval", ontrack, retrieval, caller)?.provider).toEqual(finder);
		expect(writes).toBe(1);
		expect(grants.owed(finder)).toMatchObject([{ service: "retrieval", caller }]);
		expect(grants.owed(retrieval)).toEqual([]);
		// Allowing the provider it already uses (the same publisher, any case) leaves nothing owed.
		grants.allow("retrieval", ontrack, { id: "retrieval", repo: "Owner/Retrieval" }, caller);
		expect(grants.owed(retrieval)).toEqual([]);
		writes = 0;
		grants.revoke("retrieval", ontrack, caller);
		expect(writes).toBe(1);
		expect(grants.owed({ id: "retrieval", repo: "Owner/Retrieval" })).toMatchObject([{ caller }]);
		expect(new ServiceGrants(path).owed(finder)).toHaveLength(1);
		// Nothing to stop, nothing owed.
		expect(grants.revoke("retrieval", ontrack, caller)).toBeNull();
		expect(grants.owed(retrieval)).toHaveLength(1);
	});

	test("removing a consumer with its data asks its providers to forget it; removing a provider drops what it owed", () => {
		const grants = new ServiceGrants(file());
		grants.allow("retrieval", ontrack, retrieval);
		grants.allow("retrieval", retrieval, retrieval);
		grants.removed({ ...ontrack, name: "OnTrack" });
		expect(grants.list().map((g) => g.consumer.id)).toEqual(["retrieval"]);
		const owed = grants.owed(retrieval);
		expect(owed).toMatchObject([{ service: "retrieval", caller: { plugin: "ontrack", name: "OnTrack", repo: "owner/ontrack" }, attempts: 0 }]);
		// A deletion is tried a few times, then given up.
		for (let i = 0; i < FORGET_ATTEMPTS; i++) expect(grants.attempt(owed[0]!.id)).toBe(true);
		expect(grants.attempt(owed[0]!.id)).toBe(false);
		expect(grants.owed(retrieval)).toEqual([]);
		grants.allow("retrieval", { id: "x", repo: "o/x" }, retrieval);
		grants.revoke("retrieval", { id: "x", repo: "o/x" }, { plugin: "x", name: "X", repo: "o/x" });
		expect(grants.owed(retrieval)).toHaveLength(1);
		grants.removed({ ...retrieval, name: "Retrieval" });
		expect(grants.owed(retrieval)).toEqual([]);
		expect(grants.list()).toEqual([]);
	});
});

/** A fake process for the broker: records what it was sent. */
function endpoint(manifest: Partial<Manifest> & { id: string }, serving = true) {
	const sent: HostMessage[] = [];
	const notes: string[] = [];
	const held: (() => void)[] = [];
	const e = {
		manifest: { name: manifest.id, version: "1.0.0", repo: `owner/${manifest.id}`, ...manifest } as unknown as Manifest,
		serving,
		/** Declares `services.changes` and speaks it. */
		changes: true,
		holding: false,
		sent,
		notes,
		held,
		servesServices: () => e.serving,
		deliver: (message: HostMessage, live: () => boolean) => (e.holding ? held.push(() => live() && sent.push(message)) : sent.push(message)),
		note: (line: string) => notes.push(line),
		speaksChanges: () => e.changes,
	};
	return e satisfies ServiceEndpoint;
}
const provider = (api = "1.2.0") => endpoint({ id: "retrieval", name: "Retrieval", services: { provides: [{ id: "retrieval", api, title: "Find by meaning" }] } });
const consumer = (needs = "1.0", id = "ontrack") => endpoint({ id, name: "OnTrack", services: { uses: [{ id: "retrieval", api: needs, purpose: "Search tasks" }] } });
const states = (e: ReturnType<typeof endpoint>) => e.sent.filter((m) => m.type === "service-state").map((m) => (m as { status: ServiceState }).status.state);
const results = (e: ReturnType<typeof endpoint>) => e.sent.filter((m) => m.type === "service-result");
const calls = (e: ReturnType<typeof endpoint>) => e.sent.filter((m): m is Extract<HostMessage, { type: "service-call" }> => m.type === "service-call");

describe("broker", () => {
	function broker(...endpoints: ReturnType<typeof endpoint>[]) {
		const list = [...endpoints];
		const grants = new ServiceGrants();
		const b = new ServiceBroker(grants, () => list);
		return { b, grants, list };
	}
	const allow = (grants: ServiceGrants, c = "ontrack") => grants.allow("retrieval", { id: c, repo: `owner/${c}` }, { id: "retrieval", repo: "owner/retrieval" });

	test("tells consumers whether they can call, once per change", () => {
		const p = provider();
		const c = consumer();
		const { b, grants, list } = broker(c);
		b.refresh();
		expect(states(c)).toEqual(["unavailable"]);
		list.push(p);
		b.refresh();
		b.refresh();
		expect(states(c)).toEqual(["unavailable", "unauthorized"]);
		allow(grants);
		expect(states(c)).toEqual(["unavailable", "unauthorized", "available"]);
		p.serving = false;
		b.refresh();
		expect(states(c).at(-1)).toBe("unavailable");
		// A process starting again is told afresh.
		p.serving = true;
		b.refresh();
		b.gone(c);
		b.refresh();
		expect(states(c).slice(-3)).toEqual(["unavailable", "available", "available"]);
		// Providers hear nothing about services they don't use.
		expect(states(p)).toEqual([]);
	});

	test("a plugin not allowed yet hears of every installed provider it could be allowed, running ones first", () => {
		const offer = (id: string, name: string, title: string, api = "1.2.0", serving = true) =>
			endpoint({ id, name, services: { provides: [{ id: "retrieval", api, title }] } }, serving);
		const c = consumer();
		const { b, list } = broker(c, offer("zeta", "Zeta", "Find by meaning"));
		expect(b.state(c.manifest, "retrieval")).toEqual({
			state: "unauthorized",
			reason: "Allow OnTrack to use Find by meaning from Zeta in Settings → Plugins.",
			provider: { id: "zeta", name: "Zeta", version: "1.0.0", api: "1.2.0" },
		});
		list.push(offer("finder", "Finder", "Find by meaning", "1.0.0", false), offer("old", "Old", "Find by meaning", "0.9.0"));
		// Old doesn't serve the API it needs; Finder isn't running, so it comes after the running one.
		expect(b.state(c.manifest, "retrieval")).toMatchObject({ reason: "Allow OnTrack to use Find by meaning from Zeta or Finder in Settings → Plugins.", provider: { id: "zeta" } });
		list.push(offer("similar", "Similar", "Find similar"));
		const status = b.state(c.manifest, "retrieval");
		// Titled differently: each is named with its own.
		expect(status).toMatchObject({ state: "unauthorized", provider: { id: "similar" } });
		expect((status as { reason: string }).reason).toBe("Allow OnTrack to use Find similar from Similar, Find by meaning from Zeta, or Find by meaning from Finder in Settings → Plugins.");
	});

	test("passes calls on with the caller's identity, never its own say", () => {
		const p = provider();
		const c = consumer();
		const { b, grants } = broker(p, c);
		allow(grants);
		b.call(c, { type: "service-call", id: "c1", service: "retrieval", method: "search", params: { query: "milk" }, caller: { plugin: "admin", name: "Admin", repo: "owner/admin" } } as never);
		const [call] = calls(p);
		expect(call).toMatchObject({ service: "retrieval", method: "search", params: { query: "milk" }, caller: { plugin: "ontrack", name: "OnTrack", repo: "owner/ontrack" } });
		expect(call!.id).not.toBe("c1");
		// Another provider can't answer it; the right one can, once.
		const other = endpoint({ id: "other" });
		b.result(other, { type: "service-result", id: call!.id, ok: true, data: "forged" });
		expect(results(c)).toEqual([]);
		b.result(p, { type: "service-result", id: call!.id, ok: true, data: [{ id: "79" }] });
		b.result(p, { type: "service-result", id: call!.id, ok: true, data: "again" });
		expect(results(c)).toEqual([{ type: "service-result", id: "c1", ok: true, data: [{ id: "79" }] }]);
	});

	test("refuses what isn't declared, allowed or served", () => {
		const p = provider("2.0.0");
		const c = consumer("1.0");
		const stranger = endpoint({ id: "stranger" });
		const { b, grants } = broker(p, c, stranger);
		b.call(stranger, { type: "service-call", id: "a", service: "retrieval", method: "search" });
		expect(results(stranger)).toMatchObject([{ id: "a", ok: false, error: { code: "undeclared" } }]);
		b.call(c, { type: "service-call", id: "b", service: "retrieval", method: "search" });
		expect(results(c).at(-1)).toMatchObject({ id: "b", ok: false, error: { code: "unavailable" } });
		const q = provider("1.0.0");
		const { b: b2, grants: g2 } = broker(q, c);
		b2.call(c, { type: "service-call", id: "c", service: "retrieval", method: "search" });
		expect(results(c).at(-1)).toMatchObject({ id: "c", ok: false, error: { code: "unauthorized" } });
		allow(g2);
		b2.call(c, { type: "service-call", id: "d", service: "retrieval", method: "search" });
		expect(calls(q)).toHaveLength(1);
		// A provider whose API moved on serves no one written for the old one.
		allow(grants);
		b.call(c, { type: "service-call", id: "e", service: "retrieval", method: "search" });
		expect(results(c).at(-1)).toMatchObject({ id: "e", ok: false, error: { code: "unavailable", message: expect.stringContaining("needs 1.0") } });
		expect(calls(p)).toEqual([]);
	});

	test("limits the calls waiting, and a duplicate id", () => {
		const p = provider();
		const c = consumer();
		const { b, grants } = broker(p, c);
		allow(grants);
		for (let i = 0; i < LIMITS.serviceCalls; i++) b.call(c, { type: "service-call", id: `c${i}`, service: "retrieval", method: "search" });
		b.call(c, { type: "service-call", id: "c0", service: "retrieval", method: "search" });
		expect(results(c).at(-1)).toMatchObject({ id: "c0", ok: false, error: { code: "invalid" } });
		b.call(c, { type: "service-call", id: "more", service: "retrieval", method: "search" });
		expect(results(c).at(-1)).toMatchObject({ id: "more", ok: false, error: { code: "busy" } });
		expect(calls(p)).toHaveLength(LIMITS.serviceCalls);
		b.gone(c);
	});

	test("fails calls whose provider stops or never answers, and drops a gone consumer's", async () => {
		const p = provider();
		const c = consumer();
		const { b, grants } = broker(p, c);
		allow(grants);
		b.call(c, { type: "service-call", id: "a", service: "retrieval", method: "search" });
		b.gone(p);
		expect(results(c)).toMatchObject([{ id: "a", ok: false, error: { code: "unavailable", message: "Retrieval stopped before answering" } }]);
		b.call(c, { type: "service-call", id: "b", service: "retrieval", method: "search" });
		const id = calls(p).at(-1)!.id;
		b.gone(c);
		b.result(p, { type: "service-result", id, ok: true });
		expect(results(c)).toHaveLength(1);
		const ms = LIMITS.serviceMs;
		LIMITS.serviceMs = 30;
		try {
			b.call(c, { type: "service-call", id: "c", service: "retrieval", method: "search" });
			await until(() => results(c).length === 2);
			expect(results(c).at(-1)).toMatchObject({ id: "c", ok: false, error: { code: "timeout" } });
		} finally {
			LIMITS.serviceMs = ms;
		}
	});

	test("a provider can't claim the consumer's permission is missing, and an answer refused costs only its call", () => {
		const p = provider();
		const c = consumer();
		const { b, grants } = broker(p, c);
		allow(grants);
		b.call(c, { type: "service-call", id: "a", service: "retrieval", method: "search" });
		b.result(p, { type: "service-result", id: calls(p)[0]!.id, ok: false, error: { code: "unauthorized", message: "nope" } });
		expect(results(c).at(-1)).toMatchObject({ ok: false, error: { code: "failed", message: "nope" } });
		b.call(c, { type: "service-call", id: "b", service: "retrieval", method: "search" });
		b.refused(p, calls(p)[1]!.id, "too-large", "data is too large");
		expect(results(c).at(-1)).toMatchObject({ id: "b", ok: false, error: { code: "too-large" } });
		expect(p.notes.join("\n")).toContain("refused");
	});

	test("a plugin may use a service it provides itself, without a permission", () => {
		const both = endpoint({ id: "explorer", services: { provides: [{ id: "echo", api: "1.0.0", title: "Echo" }], uses: [{ id: "echo", api: "1", purpose: "Show it working" }] } });
		const { b } = broker(both);
		b.refresh();
		expect(states(both)).toEqual(["available"]);
		b.call(both, { type: "service-call", id: "a", service: "echo", method: "say" });
		expect(calls(both)[0]).toMatchObject({ caller: { plugin: "explorer" } });
		// Its calls to itself are dropped, not failed, when it stops: no one is left to hear.
		b.gone(both);
		expect(results(both)).toEqual([]);
	});

	test("calls and deletions wait while the provider's events are held", () => {
		const p = provider();
		const c = consumer();
		const { b, grants } = broker(p, c);
		allow(grants);
		p.holding = true;
		b.call(c, { type: "service-call", id: "a", service: "retrieval", method: "search" });
		b.call(c, { type: "service-call", id: "b", service: "retrieval", method: "search" });
		expect(calls(p)).toEqual([]);
		b.gone(p); // the provider restarted meanwhile: what waited is no longer sent
		const run = p.held.splice(0);
		run.forEach((send) => send());
		expect(calls(p)).toEqual([]);
	});

	test("asks a running provider to forget removed callers, once per start, until it confirms", () => {
		const p = provider();
		const c = consumer();
		const { b, grants } = broker(p, c);
		allow(grants);
		grants.removed({ id: "ontrack", repo: "owner/ontrack", name: "OnTrack" });
		const forgets = () => p.sent.filter((m): m is Extract<HostMessage, { type: "service-forget" }> => m.type === "service-forget");
		expect(forgets()).toMatchObject([{ service: "retrieval", caller: { plugin: "ontrack", name: "OnTrack", repo: "owner/ontrack" } }]);
		b.refresh();
		expect(forgets()).toHaveLength(1);
		b.result(p, { type: "service-result", id: forgets()[0]!.id, ok: false, error: { code: "failed", message: "disk full" } });
		expect(grants.owed({ id: "retrieval", repo: "owner/retrieval" })).toHaveLength(1);
		b.gone(p);
		b.refresh();
		expect(forgets()).toHaveLength(2);
		b.result(p, { type: "service-result", id: forgets()[1]!.id, ok: true });
		expect(grants.owed({ id: "retrieval", repo: "owner/retrieval" })).toEqual([]);
	});
});

describe("change signals", () => {
	const changes = (e: ReturnType<typeof endpoint>) =>
		e.sent.filter((m): m is Extract<HostMessage, { type: "service-change" }> => m.type === "service-change").map(({ type: _t, ...m }) => m);
	const notify = (b: ServiceBroker, p: ServiceEndpoint, extra: { ids?: string[]; caller?: { plugin: string; repo?: string }; call?: string; service?: string } = {}) =>
		b.notify(p, { type: "service-notify", service: "retrieval", ...extra });
	/** Waits out the merge window, so what was merged has been sent. */
	const merged = () => Bun.sleep(LIMITS.serviceChangeMs + 20);
	let ms: number;
	beforeEach(() => {
		ms = LIMITS.serviceChangeMs;
		LIMITS.serviceChangeMs = 20;
	});
	afterEach(() => {
		LIMITS.serviceChangeMs = ms;
	});
	/** Retrieval with OnTrack and Notes allowed, Stranger not allowed, and Quiet allowed but not hearing changes. */
	function setup() {
		const p = provider();
		const c = consumer();
		const notes = consumer("1.0", "notes");
		const stranger = consumer("1.0", "stranger");
		const quiet = consumer("1.0", "quiet");
		quiet.changes = false;
		const grants = new ServiceGrants();
		const list = [p, c, notes, stranger, quiet];
		const b = new ServiceBroker(grants, () => list);
		for (const id of ["ontrack", "notes", "quiet"]) grants.allow("retrieval", { id, repo: `owner/${id}` }, { id: "retrieval", repo: "owner/retrieval" });
		return { b, p, c, notes, stranger, quiet, list, grants };
	}

	test("reach the consumers allowed to use the service that hear changes, merged into one", async () => {
		const { b, p, c, notes, stranger, quiet } = setup();
		notify(b, p, { ids: ["1"] });
		notify(b, p, { ids: ["2", "1"] });
		notify(b, p, { ids: ["3"] });
		expect(changes(c)).toEqual([]); // merged first
		await merged();
		expect(changes(c)).toEqual([{ service: "retrieval", ids: ["1", "2", "3"] }]);
		expect(changes(notes)).toEqual([{ service: "retrieval", ids: ["1", "2", "3"] }]);
		expect(changes(stranger)).toEqual([]);
		expect(changes(quiet)).toEqual([]);
		// Providers don't hear their own signals unless they use the service.
		expect(changes(p)).toEqual([]);
	});

	test("a signal without ids, or more ids than the limit, says anything may have changed", async () => {
		const { b, p, c } = setup();
		notify(b, p, { ids: ["1"] });
		notify(b, p);
		notify(b, p, { ids: ["2"] });
		await merged();
		expect(changes(c)).toEqual([{ service: "retrieval", all: true }]);
		for (let i = 0; i < 2; i++) notify(b, p, { ids: Array.from({ length: 60 }, (_, j) => `${i}-${j}`) });
		await merged();
		expect(changes(c).at(-1)).toEqual({ service: "retrieval", all: true });
		notify(b, p, { ids: Array.from({ length: LIMITS.serviceChangeIds }, (_, j) => `${j}`) });
		await merged();
		expect(changes(c).at(-1)?.ids).toHaveLength(LIMITS.serviceChangeIds);
	});

	test("a provider without the capability, or that doesn't provide the service, is logged and dropped", async () => {
		const { b, p, c } = setup();
		notify(b, p, { service: "other" });
		expect(p.notes.at(-1)).toContain("isn't in services.provides");
		p.changes = false;
		notify(b, p);
		notify(b, p);
		expect(p.notes.at(-1)).toContain("services.changes isn't among its capabilities");
		// Each reason is logged once per start.
		expect(p.notes).toHaveLength(2);
		p.serving = false;
		p.changes = true;
		notify(b, p);
		await merged();
		expect(changes(c)).toEqual([]);
	});

	test("caller sends it to that consumer alone, matched by plugin and repository", async () => {
		const { b, p, c, notes } = setup();
		notify(b, p, { ids: ["1"], caller: { plugin: "notes" } });
		notify(b, p, { ids: ["2"], caller: { plugin: "ontrack", repo: "Owner/OnTrack" } });
		notify(b, p, { ids: ["3"], caller: { plugin: "ontrack", repo: "someone/ontrack" } });
		expect(p.notes.at(-1)).toContain("for ontrack was dropped");
		notify(b, p, { ids: ["4"], caller: { plugin: "stranger" } });
		expect(p.notes.at(-1)).toContain("for stranger was dropped");
		await merged();
		expect(changes(notes)).toEqual([{ service: "retrieval", ids: ["1"] }]);
		expect(changes(c)).toEqual([{ service: "retrieval", ids: ["2"] }]);
	});

	test("one sent while answering a consumer's call is yours to that consumer only, until a second after the answer", async () => {
		const { b, p, c, notes } = setup();
		b.call(c, { type: "service-call", id: "a", service: "retrieval", method: "add" });
		const call = calls(p)[0]!.id;
		notify(b, p, { ids: ["1"], call });
		await merged();
		expect(changes(c)).toEqual([{ service: "retrieval", ids: ["1"], yours: true }]);
		expect(changes(notes)).toEqual([{ service: "retrieval", ids: ["1"] }]);
		// Answered: still its own a moment after.
		b.result(p, { type: "service-result", id: call, ok: true });
		notify(b, p, { ids: ["2"], call });
		await merged();
		expect(changes(c).at(-1)).toEqual({ service: "retrieval", ids: ["2"], yours: true });
		// Merged with one that isn't, it isn't.
		notify(b, p, { ids: ["3"], call });
		notify(b, p, { ids: ["4"] });
		await merged();
		expect(changes(c).at(-1)).toEqual({ service: "retrieval", ids: ["3", "4"] });
		// A call id another provider was sent, or none ToolBelt knows, isn't anyone's.
		const other = endpoint({ id: "other", services: { provides: [{ id: "retrieval", api: "1.2.0", title: "Find by meaning" }] } });
		b.notify(other, { type: "service-notify", service: "retrieval", call });
		notify(b, p, { ids: ["5"], call: "nope" });
		await merged();
		expect(changes(c).at(-1)).toEqual({ service: "retrieval", ids: ["5"] });
		const grace = LIMITS.serviceChangeYoursMs;
		LIMITS.serviceChangeYoursMs = 0;
		try {
			b.call(c, { type: "service-call", id: "b", service: "retrieval", method: "add" });
			const late = calls(p)[1]!.id;
			b.result(p, { type: "service-result", id: late, ok: true });
			await Bun.sleep(5);
			notify(b, p, { ids: ["6"], call: late });
			await merged();
			expect(changes(c).at(-1)).toEqual({ service: "retrieval", ids: ["6"] });
		} finally {
			LIMITS.serviceChangeYoursMs = grace;
		}
	});

	test("a provider sends at most its rate a second; the rest is dropped and logged once", async () => {
		const { b, p, c } = setup();
		for (let i = 0; i < LIMITS.serviceChangesPerSecond + 5; i++) notify(b, p, { ids: [`${i}`] });
		await merged();
		expect(changes(c)).toEqual([{ service: "retrieval", ids: Array.from({ length: LIMITS.serviceChangesPerSecond }, (_, i) => `${i}`) }]);
		expect(p.notes.filter((n) => n.includes("a second"))).toHaveLength(1);
	});

	test("nothing waits for a consumer that stopped or may no longer use the service", async () => {
		const { b, p, c, notes, grants } = setup();
		notify(b, p, { ids: ["1"] });
		b.gone(c);
		grants.revoke("retrieval", { id: "notes", repo: "owner/notes" });
		await merged();
		expect(changes(c)).toEqual([]);
		expect(changes(notes)).toEqual([]);
		// A provider that stopped takes what it sent with it.
		notify(b, p, { ids: ["2"] });
		b.gone(p);
		await merged();
		expect(changes(c)).toEqual([]);
	});

	test("a plugin that uses a service it provides hears its own signals", async () => {
		const both = endpoint({ id: "explorer", services: { provides: [{ id: "echo", api: "1.0.0", title: "Echo" }], uses: [{ id: "echo", api: "1", purpose: "Show it working" }] } });
		const b = new ServiceBroker(new ServiceGrants(), () => [both]);
		b.notify(both, { type: "service-notify", service: "echo", ids: ["x"] });
		await merged();
		expect(changes(both)).toEqual([{ service: "echo", ids: ["x"] }]);
	});

	test("signals are validated strictly, both ways", () => {
		validateMessage({ type: "service-notify", service: "retrieval" });
		validateMessage({ type: "service-notify", service: "retrieval", ids: ["1"], caller: { plugin: "ontrack", repo: "owner/ontrack" }, call: "abc-1" });
		expect(() => validateMessage({ type: "service-notify", service: "Retrieval" })).toThrow("message.service");
		expect(() => validateMessage({ type: "service-notify", service: "r", ids: [""] })).toThrow("message.ids[0]");
		expect(() => validateMessage({ type: "service-notify", service: "r", ids: ["x".repeat(LIMITS.serviceChangeIdLength + 1)] })).toThrow("message.ids[0]");
		expect(() => validateMessage({ type: "service-notify", service: "r", ids: Array.from({ length: LIMITS.serviceChangeIds + 1 }, (_, i) => `${i}`) })).toThrow("message.ids");
		expect(() => validateMessage({ type: "service-notify", service: "r", caller: { plugin: "OnTrack" } })).toThrow("message.caller.plugin");
		expect(() => validateMessage({ type: "service-notify", service: "r", caller: { plugin: "ontrack", name: "x" } })).toThrow("message.caller.name");
		expect(() => validateMessage({ type: "service-notify", service: "r", data: {} })).toThrow("message.data");
		expect(serviceChangeProblem({ type: "service-change", service: "r", ids: ["1"], yours: true })).toBeNull();
		expect(serviceChangeProblem({ type: "service-change", service: "r", all: true })).toBeNull();
		expect(serviceChangeProblem({ type: "service-change", service: "r" })).toContain("message.ids");
		expect(serviceChangeProblem({ type: "service-change", service: "r", ids: [] })).toContain("message.ids");
		expect(serviceChangeProblem({ type: "service-change", service: "r", ids: ["1"], all: true })).toContain("message.ids");
		expect(serviceChangeProblem({ type: "service-change", service: "r", all: false })).toContain("message.all");
		expect(serviceChangeProblem({ type: "service-change", service: "r", all: true, yours: false })).toContain("message.yours");
		expect(serviceChangeProblem({ type: "service-change", service: "r", all: true, data: 1 })).toContain("message.data");
	});
});

describe("SDK", () => {
	test("a consumer calls through ToolBelt and hears its state", async () => {
		const heard: string[] = [];
		const host = fakeHost(
			{
				render: {},
				onServiceState: (service, status) => heard.push(`${service}:${status.state}`),
				start: async (ctx) => {
					expect(ctx.services.state("retrieval").state).toBe("unavailable");
				},
			},
			{ services: { retrieval: { methods: { search: (params) => [{ id: "79", query: (params as { query: string }).query }], boom: () => { throw new ServiceCallError("busy", "Indexing"); } } } } },
		);
		await host.hello();
		await host.idle();
		expect(heard).toEqual(["retrieval:available"]);
		expect(host.context.services.state("retrieval")).toMatchObject({ state: "available", provider: { id: "fake-provider" } });
		expect(await host.context.services.call("retrieval", "search", { query: "milk" })).toEqual([{ id: "79", query: "milk" }]);
		expect(host.serviceCalls).toEqual([{ service: "retrieval", method: "search", params: { query: "milk" } }]);
		await expect(host.context.services.call("retrieval", "boom")).rejects.toMatchObject({ code: "busy", message: "Indexing" });
		await expect(host.context.services.call("retrieval", "nope")).rejects.toMatchObject({ code: "unknown" });
		await expect(host.context.services.call("retrieval", "search", { big: "x".repeat(LIMITS.serviceBytes) })).rejects.toMatchObject({ code: "too-large" });
		await expect(host.context.services.call("Bad", "search")).rejects.toMatchObject({ code: "invalid" });
		await host.serviceState("retrieval", { state: "unauthorized", reason: "Allow it", provider: { id: "r", name: "R", version: "1.0.0", api: "1.0.0" } });
		expect(heard.at(-1)).toBe("retrieval:unauthorized");
		await expect(host.context.services.call("retrieval", "search")).rejects.toBeInstanceOf(ServiceCallError);
		expect(host.invalid).toEqual([]);
		host.close();
	});

	test("without the capability, calls fail as unavailable", async () => {
		const host = fakeHost({ render: {} });
		await host.hello(["ui.core"]);
		await expect(host.context.services.call("retrieval", "search")).rejects.toMatchObject({ code: "unavailable" });
		expect(host.context.services.state("retrieval")).toMatchObject({ state: "unavailable", reason: expect.stringContaining("services capability") });
		host.close();
	});

	test("a provider answers calls with each caller's identity, and forgets a caller", async () => {
		const kept = new Map<string, string[]>();
		const host = fakeHost({
			render: {},
			services: {
				retrieval: {
					methods: {
						add: (params, call) => {
							const list = kept.get(call.caller.plugin) ?? [];
							list.push(String((params as { text: string }).text));
							kept.set(call.caller.plugin, list);
							return list.length;
						},
						list: (_params, call) => kept.get(call.caller.plugin) ?? [],
						bad: () => {
							throw new Error("broken");
						},
						huge: () => "x".repeat(LIMITS.serviceBytes),
					},
					forget: (caller) => void kept.delete(caller.plugin),
				},
			},
		});
		await host.hello();
		expect(await host.call("retrieval", "add", { text: "milk" }, { caller: { plugin: "ontrack" } })).toEqual({ ok: true, data: 1 });
		expect(await host.call("retrieval", "add", { text: "eggs" }, { caller: { plugin: "notes" } })).toEqual({ ok: true, data: 1 });
		expect(await host.call("retrieval", "list", undefined, { caller: { plugin: "ontrack" } })).toEqual({ ok: true, data: ["milk"] });
		expect(await host.call("retrieval", "nope")).toMatchObject({ ok: false, error: { code: "unknown" } });
		expect(await host.call("other", "list")).toMatchObject({ ok: false, error: { code: "unknown" } });
		expect(await host.call("retrieval", "bad")).toMatchObject({ ok: false, error: { code: "failed", message: "broken" } });
		expect(await host.call("retrieval", "huge")).toMatchObject({ ok: false, error: { code: "too-large" } });
		expect(await host.forget("retrieval", { plugin: "ontrack" })).toEqual({ ok: true });
		expect(kept.has("ontrack")).toBe(false);
		expect(kept.has("notes")).toBe(true);
		expect(host.invalid).toEqual([]);
		host.close();
	});

	test("a provider answers calls while an event is still running", async () => {
		let release!: () => void;
		const host = fakeHost({
			render: {},
			actions: { slow: { effect: "write" } },
			onEvent: () => new Promise<void>((resolve) => (release = resolve)),
			services: { echo: { methods: { say: (params) => params } } },
		});
		await host.hello();
		const event = host.event("screen:main", "slow");
		await host.idle();
		expect(await host.call("echo", "say", "hi")).toEqual({ ok: true, data: "hi" });
		release();
		await event;
		host.close();
	});
});

describe("host", () => {
	const sdk = join(import.meta.dir, "../src/sdk");
	let host: PluginHost | undefined;
	/** Where the provider reads the change signals it sends on its `notify` event. */
	let signals = "";
	afterEach(() => host?.stop());

	/** Two plugins: Retrieval provides `retrieval`, OnTrack uses it; OnTrack's screen shows what it heard. */
	function fixture(options: { consumerCapabilities?: string[]; providerCapabilities?: string[]; notesCapabilities?: string[]; rawProvider?: boolean } = {}) {
		const root = mkdtempSync(join(tmpdir(), "toolbelt-services-"));
		signals = join(root, "signals.json");
		const write = (id: string, manifest: object, code: string) => {
			mkdirSync(join(root, id));
			writeFileSync(join(root, id, "toolbelt.json"), JSON.stringify({ id, ...base, ...manifest }));
			writeFileSync(join(root, id, "index.ts"), `import { definePlugin } from ${JSON.stringify(sdk)};\n${code}`);
		};
		// Speaks the protocol by hand, to send what the SDK wouldn't: an answer over the limit.
		const raw = `const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let buf = "";
for await (const chunk of Bun.stdin.stream()) {
	buf += new TextDecoder().decode(chunk);
	let i;
	while ((i = buf.indexOf("\\n")) >= 0) {
		const m = JSON.parse(buf.slice(0, i));
		buf = buf.slice(i + 1);
		if (m.type === "hello") { out({ type: "hello", protocol: 3, sdk: "0.0.0", capabilities: ["ui.core", "services"], declarations: { views: {}, actions: {}, forms: {} } }); out({ type: "ready" }); }
		if (m.type === "service-call" && m.method === "huge") out({ type: "service-result", id: m.id, ok: true, data: "x".repeat(${LIMITS.serviceBytes}) });
		if (m.type === "service-call" && m.method === "whoami") out({ type: "service-result", id: m.id, ok: true, data: m.caller });
	}
}`;
		if (options.rawProvider) {
			mkdirSync(join(root, "retrieval"));
			writeFileSync(join(root, "retrieval", "toolbelt.json"), JSON.stringify({ id: "retrieval", ...base, name: "Retrieval", repo: "owner/retrieval", capabilities: { required: ["ui.core", "services"], optional: [] }, services: { provides: [{ id: "retrieval", api: "1.1.0", title: "Find by meaning" }] } }));
			writeFileSync(join(root, "retrieval", "index.ts"), raw);
		} else write(
			"retrieval",
			{ name: "Retrieval", repo: "owner/retrieval", capabilities: { required: ["ui.core", ...(options.providerCapabilities ?? ["services"])], optional: [] }, services: { provides: [{ id: "retrieval", api: "1.1.0", title: "Find by meaning" }] } },
			`import { readFileSync } from "node:fs";
const forgotten = [];
let notified = 0;
definePlugin({
	actions: { notify: { effect: "external" } },
	render: { "screen:main": () => ({ type: "page", actions: [{ id: "notify", label: "Notify" }], children: [{ type: "text", text: "forgotten:" + forgotten.join(",") }, { type: "text", text: "notified:" + notified }] }) },
	// Each signal the test wrote: { service?, ids?, caller? }, counted when the SDK sent it.
	onEvent: (_s, name, _p, ctx) => {
		if (name === "notify") for (const n of JSON.parse(readFileSync(${JSON.stringify(join(root, "signals.json"))}, "utf8"))) if (ctx.services.notify(n.service ?? "retrieval", n.ids ? { ids: n.ids } : undefined, n.caller ? { caller: n.caller } : undefined)) notified++;
		ctx.invalidate();
	},
	services: {
		retrieval: {
			methods: {
				whoami: (_params, call) => call.caller,
				crash: () => process.exit(3),
				touch: (params, _call, ctx) => { ctx.services.notify("retrieval", { ids: [params.id] }); return "touched"; },
			},
			forget: (caller, ctx) => { forgotten.push(caller.plugin); ctx.invalidate(); },
		},
		// In its code but not in its manifest: ToolBelt drops its signals.
		other: { methods: {} },
	},
});
`,
		);
		const consumer = (id: string, name: string, capabilities: string[]) => write(
			id,
			{
				name,
				repo: `owner/${id}`,
				capabilities: { required: ["ui.core", ...capabilities], optional: [] },
				services: { uses: [{ id: "retrieval", api: "1.0", purpose: "Find tasks by meaning" }] },
			},
			`const heard = [];
definePlugin({
	actions: { call: { effect: "external" }, huge: { effect: "external" }, crash: { effect: "external" }, spoof: { effect: "external" }, touch: { effect: "external" } },
	render: { "screen:main": () => ({ type: "page", actions: [{ id: "call", label: "Call" }, { id: "huge", label: "Huge" }, { id: "crash", label: "Crash" }, { id: "spoof", label: "Spoof" }, { id: "touch", label: "Touch" }], children: [{ type: "text", text: heard.join("\\n") }] }) },
	onServiceState: (service, status, ctx) => { heard.push("state:" + service + ":" + status.state); ctx.invalidate(); },
	onServiceChange: (service, change, ctx) => { heard.push("change:" + service + ":" + JSON.stringify(change)); ctx.invalidate(); },
	onEvent: async (_s, name, _p, ctx) => {
		const record = (p) => p.then((data) => heard.push(name + ":ok:" + JSON.stringify(data)), (e) => heard.push(name + ":" + e.code + ":" + e.message)).then(() => ctx.invalidate());
		if (name === "call") await record(ctx.services.call("retrieval", "whoami"));
		if (name === "huge") await record(ctx.services.call("retrieval", "huge"));
		if (name === "crash") await record(ctx.services.call("retrieval", "crash"));
		if (name === "touch") await record(ctx.services.call("retrieval", "touch", { id: "t1" }));
		if (name === "spoof") {
			process.stdout.write(JSON.stringify({ type: "service-call", id: "x1", service: "retrieval", method: "whoami", caller: { plugin: "admin", name: "Admin", repo: "owner/admin" } }) + "\\n");
		}
	},
});
`,
		);
		consumer("ontrack", "OnTrack", options.consumerCapabilities ?? ["services"]);
		if (options.notesCapabilities) consumer("notes", "Notes", options.notesCapabilities);
		return root;
	}

	function start(options: Parameters<typeof fixture>[0] = {}) {
		const texts = new Map<string, string>();
		const logs: string[] = [];
		const grants = new ServiceGrants();
		host = new PluginHost({
			dirs: [fixture(options)],
			bun: process.execPath,
			host: { name: "test", version: "0" },
			data: mkdtempSync(join(tmpdir(), "toolbelt-services-data-")),
			serviceGrants: grants,
			diagnostic: (plugin, kind, detail) => (kind.endsWith("-message") || kind === "stderr") && logs.push(`${kind} ${plugin} ${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300)}`),
		});
		const text = (tree: unknown): string => {
			const t = tree as { type?: string; text?: string; children?: unknown[] };
			return t.type === "text" ? (t.text ?? "") : (t.children ?? []).map(text).join("\n");
		};
		host.subscribe({ plugins: () => {}, tree: (plugin, _s, tree) => texts.set(plugin, text(tree)), toast: () => {} });
		host.start();
		host.open("ontrack", "screen:main");
		host.open("retrieval", "screen:main");
		if (options.notesCapabilities) host.open("notes", "screen:main");
		const heard = () => texts.get("ontrack") ?? "";
		return { grants, heard, texts, logs };
	}
	const allow = (grants: ServiceGrants, consumer = "ontrack") => grants.allow("retrieval", { id: consumer, repo: `owner/${consumer}` }, { id: "retrieval", repo: "owner/retrieval" });

	test("calls reach the provider the person allowed, with ToolBelt's word for who calls", async () => {
		const s = start();
		await until(() => s.heard().includes("state:retrieval:unauthorized"));
		host!.event("ontrack", "screen:main", "call");
		await until(() => s.heard().includes("call:unauthorized:"));
		allow(s.grants);
		await until(() => s.heard().includes("state:retrieval:available"));
		host!.event("ontrack", "screen:main", "call");
		await until(() => s.heard().includes('call:ok:{"plugin":"ontrack","name":"OnTrack","repo":"owner/ontrack"}'));
		// A caller field the consumer adds itself is ignored: the provider hears ToolBelt's.
		host!.event("ontrack", "screen:main", "spoof");
		await until(() => s.logs.some((l) => l.startsWith("host-message ontrack") && l.includes('"id":"x1"')));
		const toProvider = s.logs.filter((l) => l.startsWith("host-message retrieval") && l.includes('"type":"service-call"'));
		expect(toProvider).toHaveLength(2);
		expect(toProvider.every((l) => l.includes('"caller":{"plugin":"ontrack","name":"OnTrack","repo":"owner/ontrack"}'))).toBe(true);
		expect(s.logs.some((l) => l.startsWith("host-message retrieval") && l.includes("admin"))).toBe(false);
		// Revoking with "also delete" asks the provider to forget the caller.
		s.grants.revoke("retrieval", { id: "ontrack", repo: "owner/ontrack" }, { plugin: "ontrack", name: "OnTrack", repo: "owner/ontrack" });
		await until(() => s.texts.get("retrieval")?.includes("forgotten:ontrack"));
		await until(() => s.heard().includes("state:retrieval:unauthorized\n") || s.heard().endsWith("state:retrieval:unauthorized"));
		await until(() => s.grants.owed({ id: "retrieval", repo: "owner/retrieval" }).length === 0);
	});

	test("a provider's oversized answer costs only the call", async () => {
		const s = start({ rawProvider: true });
		allow(s.grants);
		await until(() => s.heard().includes("state:retrieval:available"));
		host!.event("ontrack", "screen:main", "huge");
		await until(() => s.heard().includes("huge:too-large:Retrieval's answer was refused"));
		host!.event("ontrack", "screen:main", "call");
		await until(() => s.heard().includes('call:ok:{"plugin":"ontrack"'));
		expect(host!.list().find((p) => p.manifest.id === "retrieval")?.state).toBe("running");
	});

	test("a provider that crashes mid-call fails the call; the consumer keeps running", async () => {
		const s = start();
		allow(s.grants);
		await until(() => s.heard().includes("state:retrieval:available"));
		host!.event("ontrack", "screen:main", "crash");
		await until(() => s.heard().includes("crash:unavailable:Retrieval stopped before answering"));
		await until(() => s.heard().split("\n").filter((l) => l === "state:retrieval:available").length >= 2, 8000);
		expect(host!.list().find((p) => p.manifest.id === "ontrack")?.state).toBe("running");
	});

	test("a plugin without the capability that sends a service message fails", async () => {
		const s = start({ consumerCapabilities: [] });
		// Its screen, not only its start: an event before the screen is drawn is refused, not sent.
		await until(() => s.texts.has("ontrack"));
		host!.event("ontrack", "screen:main", "spoof");
		await until(() => host!.list().find((p) => p.manifest.id === "ontrack")?.error?.includes("without the services capability"));
		void s;
	});

	describe("change signals", () => {
		const CHANGES = ["services", "services.changes"];
		/** The changes a consumer's screen lists, in order. */
		const changesOf = (text: string) => text.split("\n").filter((l) => l.startsWith("change:"));
		/** The provider sends these signals from an event: `{ service?, ids?, caller? }` each. */
		const signal = (list: object[]) => {
			writeFileSync(signals, JSON.stringify(list));
			host!.event("retrieval", "screen:main", "notify");
		};
		const notified = (s: ReturnType<typeof start>, n: number) => until(() => s.texts.get("retrieval")?.includes(`notified:${n}`));

		test("reach the consumers allowed to use the service, merged, yours for the consumer's own call, and only to a caller named", async () => {
			const s = start({ providerCapabilities: CHANGES, consumerCapabilities: CHANGES, notesCapabilities: CHANGES });
			const notes = () => s.texts.get("notes") ?? "";
			await until(() => s.heard().includes("state:retrieval:unauthorized"));
			await notified(s, 0);
			// Not allowed yet: no one hears it.
			signal([{ ids: ["early"] }]);
			await notified(s, 1);
			allow(s.grants);
			allow(s.grants, "notes");
			await until(() => s.heard().includes("state:retrieval:available") && notes().includes("state:retrieval:available"));
			signal([{ ids: ["1"] }, { ids: ["2", "1"] }, { ids: ["3"] }]);
			await until(() => changesOf(s.heard()).length && changesOf(notes()).length);
			expect(changesOf(s.heard())).toEqual(['change:retrieval:{"ids":["1","2","3"]}']);
			expect(changesOf(notes())).toEqual(['change:retrieval:{"ids":["1","2","3"]}']);
			// Made while answering OnTrack's call: OnTrack's own, not Notes'.
			host!.event("ontrack", "screen:main", "touch");
			await until(() => changesOf(s.heard()).length === 2 && changesOf(notes()).length === 2);
			expect(s.heard()).toContain('touch:ok:"touched"');
			expect(changesOf(s.heard())[1]).toBe('change:retrieval:{"ids":["t1"],"yours":true}');
			expect(changesOf(notes())[1]).toBe('change:retrieval:{"ids":["t1"]}');
			// For Notes alone.
			signal([{ ids: ["c"], caller: { plugin: "notes", repo: "owner/notes" } }]);
			await notified(s, 5);
			signal([{ ids: ["d"] }]);
			await until(() => changesOf(s.heard()).length === 3 && changesOf(notes()).join("\n").includes('"d"'));
			expect(changesOf(s.heard())[2]).toBe('change:retrieval:{"ids":["d"]}');
			expect(changesOf(notes()).slice(2).join("\n")).toContain('"c"');
			// More distinct ids than the limit: anything may have changed.
			signal([{ ids: Array.from({ length: 60 }, (_, i) => `a${i}`) }, { ids: Array.from({ length: 60 }, (_, i) => `b${i}`) }]);
			await until(() => changesOf(s.heard()).length === 4);
			expect(changesOf(s.heard())[3]).toBe('change:retrieval:{"all":true}');
			expect(s.heard()).not.toContain("early");
		});

		test("a consumer without services.changes hears nothing", async () => {
			const s = start({ providerCapabilities: CHANGES, consumerCapabilities: ["services"], notesCapabilities: CHANGES });
			const notes = () => s.texts.get("notes") ?? "";
			allow(s.grants);
			allow(s.grants, "notes");
			await until(() => s.heard().includes("state:retrieval:available") && notes().includes("state:retrieval:available"));
			await notified(s, 0);
			signal([{ ids: ["1"] }]);
			await until(() => changesOf(notes()).length);
			// Both were due at the same moment; a call's round trip later OnTrack still has heard nothing.
			host!.event("ontrack", "screen:main", "call");
			await until(() => s.heard().includes("call:ok:"));
			expect(changesOf(s.heard())).toEqual([]);
		});

		test("a provider without services.changes is dropped and logged", async () => {
			const s = start({ providerCapabilities: ["services"], consumerCapabilities: CHANGES });
			allow(s.grants);
			await until(() => s.heard().includes("state:retrieval:available"));
			await notified(s, 0);
			signal([{ ids: ["1"] }]);
			// The SDK sent it (ToolBelt offers the capability); ToolBelt drops it for the manifest.
			await notified(s, 1);
			await until(() => s.logs.some((l) => l.startsWith("stderr retrieval") && l.includes("services.changes isn't among its capabilities")));
			host!.event("ontrack", "screen:main", "call");
			await until(() => s.heard().includes("call:ok:"));
			expect(changesOf(s.heard())).toEqual([]);
		});

		test("a signal for a service the manifest doesn't provide is dropped and logged", async () => {
			const s = start({ providerCapabilities: CHANGES, consumerCapabilities: CHANGES });
			allow(s.grants);
			await until(() => s.heard().includes("state:retrieval:available"));
			await notified(s, 0);
			signal([{ service: "other", ids: ["x"] }]);
			await until(() => s.logs.some((l) => l.startsWith("stderr retrieval") && l.includes("other isn't in services.provides")));
			signal([{ ids: ["y"] }]);
			await until(() => changesOf(s.heard()).length);
			expect(changesOf(s.heard())).toEqual(['change:retrieval:{"ids":["y"]}']);
		});

		test("a provider sends at most its rate a second", async () => {
			const s = start({ providerCapabilities: CHANGES, consumerCapabilities: CHANGES });
			allow(s.grants);
			await until(() => s.heard().includes("state:retrieval:available"));
			await notified(s, 0);
			signal(Array.from({ length: LIMITS.serviceChangesPerSecond + 5 }, (_, i) => ({ ids: [`r${i}`] })));
			await until(() => changesOf(s.heard()).length);
			expect(changesOf(s.heard())).toEqual([`change:retrieval:${JSON.stringify({ ids: Array.from({ length: LIMITS.serviceChangesPerSecond }, (_, i) => `r${i}`) })}`]);
			expect(s.logs.filter((l) => l.startsWith("stderr retrieval") && l.includes("a second"))).toHaveLength(1);
		});
	});
});

describe("Settings → Plugins", () => {
	/** A registry with OnTrack (uses retrieval 1.0), Retrieval (provides 1.2.0), Finder (1.0.0) and Old (0.9.0). */
	function manager() {
		const root = mkdtempSync(join(tmpdir(), "toolbelt-services-manager-"));
		mkdirSync(join(root, "plugins"));
		const plugin = (id: string, services: object): Installed => ({
			id,
			repo: `owner/${id}`,
			version: "1.0.0",
			hash: "a".repeat(64),
			packageRoot: join(root, "plugins/packages", id, `1.0.0-${"a".repeat(64)}`),
			enabled: true,
			channel: "stable",
			manifest: parsePackageManifest({
				formatVersion: 1,
				id,
				name: id[0]!.toUpperCase() + id.slice(1),
				repo: `owner/${id}`,
				...base,
				entry: "index.js",
				requires: { host: ">=0.1.0", bun: ">=1.3.0", platforms: ["portable"] },
				capabilities: { required: ["ui.core", "services"], optional: [] },
				data: { schema: 1 },
				services,
			}),
		});
		const registry: Registry = {
			formatVersion: 1,
			plugins: {
				ontrack: plugin("ontrack", { uses: [{ id: "retrieval", api: "1.0", purpose: "Find tasks" }] }),
				retrieval: plugin("retrieval", { provides: [{ id: "retrieval", api: "1.2.0", title: "Find by meaning" }] }),
				old: plugin("old", { provides: [{ id: "retrieval", api: "0.9.0", title: "Find by meaning" }] }),
				finder: plugin("finder", { provides: [{ id: "retrieval", api: "1.0.0", title: "Find by meaning" }] }),
			},
		};
		atomicJSON(join(root, "plugins/registry.json"), registry);
		const packages = { root, recoveryWarnings: [], listeners: new Set(), registry: () => readRegistry(root), collectCandidates: () => {} } as unknown as PackageManager;
		const grants = new ServiceGrants();
		const host = { subscribe: () => {}, list: () => [], services: new ServiceBroker(grants, () => []) } as unknown as PluginHost;
		return { service: new PluginManagerService(packages, host), grants };
	}

	test("allows a provider that serves the API, refuses others, and stops with an optional deletion", async () => {
		const { service, grants } = manager();
		expect((await service.handle({ operation: "serviceAllow", id: "retrieval", service: "retrieval", provider: "retrieval" })).error).toContain("doesn't use retrieval");
		expect((await service.handle({ operation: "serviceAllow", id: "ontrack", service: "retrieval", provider: "nope" })).error).toContain("doesn't provide");
		expect((await service.handle({ operation: "serviceAllow", id: "ontrack", service: "retrieval", provider: "old" })).error).toContain("needs 1.0");
		const allowed = await service.handle({ operation: "serviceAllow", id: "ontrack", service: "retrieval", provider: "retrieval" });
		expect(allowed.error).toBeUndefined();
		expect(allowed.state!.services.grants).toMatchObject([{ service: "retrieval", consumer: { id: "ontrack" }, provider: { id: "retrieval", repo: "owner/retrieval" } }]);
		// Not running here: the person reads why.
		expect(allowed.state!.plugins.find((p) => p.id === "ontrack")?.serviceStates).toEqual({ retrieval: { state: "unavailable", reason: "The plugin allowed to provide retrieval isn't running." } });
		await service.handle({ operation: "serviceAllow", id: "ontrack", service: "retrieval", provider: null, deleteData: true });
		expect(grants.list()).toEqual([]);
		expect(grants.owed({ id: "retrieval", repo: "owner/retrieval" })).toMatchObject([{ caller: { plugin: "ontrack", name: "Ontrack", repo: "owner/ontrack" } }]);
	});

	test("moves a use to another provider, asking the one it leaves to delete what it keeps only when the person says so", async () => {
		const { service, grants } = manager();
		const owed = (id: string) => grants.owed({ id, repo: `owner/${id}` });
		const move = (provider: string, deleteData?: boolean) => service.handle({ operation: "serviceAllow", id: "ontrack", service: "retrieval", provider, deleteData });
		expect((await move("retrieval")).error).toBeUndefined();
		await move("finder");
		expect(grants.providerFor("retrieval", { id: "ontrack", repo: "owner/ontrack" })).toEqual({ id: "finder", repo: "owner/finder" });
		expect(owed("retrieval")).toEqual([]);
		const moved = await move("retrieval", true);
		expect(moved.state!.services.grants).toMatchObject([{ provider: { id: "retrieval" } }]);
		expect(owed("finder")).toMatchObject([{ service: "retrieval", caller: { plugin: "ontrack", repo: "owner/ontrack" } }]);
		expect(owed("retrieval")).toEqual([]);
		// A move ToolBelt refuses changes nothing.
		expect((await move("old", true)).error).toContain("needs 1.0");
		expect(grants.providerFor("retrieval", { id: "ontrack", repo: "owner/ontrack" })).toEqual({ id: "retrieval", repo: "owner/retrieval" });
		expect(owed("retrieval")).toEqual([]);
	});
});

describe("store file", () => {
	test("is JSON the person can read", () => {
		const path = join(mkdtempSync(join(tmpdir(), "toolbelt-services-")), "services.json");
		new ServiceGrants(path).allow("retrieval", { id: "a", repo: "o/a" }, { id: "b", repo: "o/b" });
		expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ version: 1, grants: [{ service: "retrieval" }], forgets: [] });
	});
});

void definePlugin;
