// The service broker (capability `services`; docs/plugins.md, "Services"). A plugin calls a service
// its manifest `uses`; ToolBelt picks the provider the person allowed it to use, passes the call on
// with the caller's identity (its own, never the caller's say) and a call id of its own, and passes
// the answer back. It tells consumers whether they can call each service now, asks providers to
// delete what they keep for callers that went, and contains every failure to the call it belongs to.
// With `services.changes` it passes a provider's word that its data changed to the consumers allowed
// to use it from that provider, merged per consumer (docs/plugins.md, "When a provider's data changes").
import type { HostMessage, Manifest, PluginMessage } from "../shared/protocol";
import type { PackageManifest } from "../shared/package";
import { LIMITS } from "../shared/package";
import { apiServes, type ServiceCaller, type ServiceError, type ServiceErrorCode, type ServiceProvider, type ServiceState } from "../shared/services";
import { sameIdentity, type PluginIdentity, type ServiceGrants } from "./service-grants";

/** A plugin process as the broker sees it (`PluginProcess`). */
export interface ServiceEndpoint {
	readonly manifest: Manifest;
	/** Running, in active mode, and its SDK speaks `services`: it can take calls and states. */
	servesServices(): boolean;
	/** Sends a message; one that waits for a hold (`holdEvents`) goes only if `live()` still says so. */
	deliver(message: HostMessage, live: () => boolean): void;
	/** Logs a line in the plugin's log. */
	note(line: string): void;
	/** Its manifest declares `services.changes` and its SDK speaks it: it may send and hear change signals. */
	speaksChanges(): boolean;
}

type Call = {
	consumer: ServiceEndpoint;
	/** The consumer's own id for it. */
	id: string;
	provider: ServiceEndpoint;
	service: string;
	method: string;
	timer: ReturnType<typeof setTimeout>;
};
type Forgetting = { provider: ServiceEndpoint; forget: string; timer: ReturnType<typeof setTimeout> };
/** Change signals for one consumer of one provider's service, merged until `timer` sends them. */
type Change = {
	provider: ServiceEndpoint;
	consumer: ServiceEndpoint;
	service: string;
	ids: Set<string>;
	/** Anything may have changed: a signal without ids, or more ids than `LIMITS.serviceChangeIds`. */
	all: boolean;
	/** Every signal merged was sent while answering a call from this consumer. */
	yours: boolean;
	timer: ReturnType<typeof setTimeout>;
};

/** Provider errors that would mislead a caller about its permission are reported as `failed`. */
const HOST_ONLY: ServiceErrorCode[] = ["unauthorized", "undeclared"];

export const identityOf = (manifest: Manifest): PluginIdentity => ({ id: manifest.id, repo: (manifest as PackageManifest).repo ?? "local" });
const callerOf = (manifest: Manifest): ServiceCaller => ({ plugin: manifest.id, name: manifest.name, repo: identityOf(manifest).repo });
const provision = (manifest: Manifest, service: string) => manifest.services?.provides?.find((p) => p.id === service);
const use = (manifest: Manifest, service: string) => manifest.services?.uses?.find((u) => u.id === service);
const or = (items: string[]) => new Intl.ListFormat("en", { type: "disjunction" }).format(items);
/**
 * The providers the person could allow, for a sentence: "Find by meaning from Finder Index or
 * Retrieval", or each with its own title when they title the service differently.
 */
function offers(providers: Manifest[], service: string) {
	const titles = new Set(providers.map((p) => provision(p, service)!.title));
	if (titles.size === 1) return `${[...titles][0]} from ${or(providers.map((p) => p.name))}`;
	return or(providers.map((p) => `${provision(p, service)!.title} from ${p.name}`));
}

export class ServiceBroker {
	/** ToolBelt's call id → the call waiting for its provider. */
	private calls = new Map<string, Call>();
	/** ToolBelt's forget id → the forget waiting for its provider. */
	private forgetting = new Map<string, Forgetting>();
	/** Forgets already sent to each endpoint since it started: one try per start. */
	private tried = new WeakMap<ServiceEndpoint, Set<string>>();
	/** The last state each endpoint was told, per service (JSON). */
	private told = new WeakMap<ServiceEndpoint, Map<string, string>>();
	/** Change signals waiting to be sent, one per provider, service and consumer. */
	private changes = new Set<Change>();
	/** Calls answered lately (ToolBelt's id): a signal sent from one still counts as its consumer's. */
	private answered = new Map<string, { provider: ServiceEndpoint; consumer: ServiceEndpoint; until: number }>();
	/** Each provider's change signals in the current second. */
	private rates = new WeakMap<ServiceEndpoint, { from: number; count: number; told: boolean }>();
	/** Why an endpoint's change signals were dropped, logged once each since it started. */
	private warned = new WeakMap<ServiceEndpoint, Set<string>>();

	constructor(
		readonly grants: ServiceGrants,
		/** The plugins ToolBelt runs now (not probes). */
		private readonly endpoints: () => Iterable<ServiceEndpoint>,
	) {
		grants.subscribe(() => this.refresh());
	}

	/** Whether `consumer` can use `service` now, as it would be told. */
	state(consumer: Manifest, service: string): ServiceState {
		const needs = use(consumer, service)?.api ?? "0";
		const allowed = this.allowedFor(consumer, service);
		if (!allowed) {
			// Every installed provider the person could allow, running ones first; `provider` is the first.
			const offering = [...this.endpoints()]
				.filter((p) => apiServes(provision(p.manifest, service)?.api ?? "", needs))
				.sort((a, b) => Number(b.servesServices()) - Number(a.servesServices()) || a.manifest.name.localeCompare(b.manifest.name));
			if (!offering.length) return { state: "unavailable", reason: `No installed plugin provides ${service} ${needs}.` };
			return {
				state: "unauthorized",
				reason: `Allow ${consumer.name} to use ${offers(offering.map((p) => p.manifest), service)} in Settings → Plugins.`,
				provider: this.providerOf(offering[0]!.manifest, service),
			};
		}
		const endpoint = this.find(allowed);
		if (!endpoint) return { state: "unavailable", reason: `The plugin allowed to provide ${service} isn't running.` };
		const offered = provision(endpoint.manifest, service);
		if (!offered) return { state: "unavailable", reason: `${endpoint.manifest.name} no longer provides ${service}.` };
		if (!endpoint.servesServices()) return { state: "unavailable", reason: `${endpoint.manifest.name} isn't running.` };
		if (!apiServes(offered.api, needs))
			return { state: "unavailable", reason: `${endpoint.manifest.name} provides ${service} ${offered.api}; ${consumer.name} needs ${needs}.` };
		return { state: "available", provider: this.providerOf(endpoint.manifest, service) };
	}

	/** A consumer's `service-call`: checked, then passed to the provider or answered at once. */
	call(consumer: ServiceEndpoint, message: Extract<PluginMessage, { type: "service-call" }>) {
		const refuse = (code: ServiceErrorCode, text: string) => consumer.deliver({ type: "service-result", id: message.id, ok: false, error: { code, message: text } }, () => true);
		const { manifest } = consumer;
		if (!use(manifest, message.service)) return refuse("undeclared", `${message.service} isn't in services.uses of toolbelt.json`);
		for (const call of this.calls.values())
			if (call.consumer === consumer && call.id === message.id) return refuse("invalid", `A call with id ${message.id} is still waiting`);
		if ([...this.calls.values()].filter((c) => c.consumer === consumer).length >= LIMITS.serviceCalls)
			return refuse("busy", `Too many service calls waiting (at most ${LIMITS.serviceCalls})`);
		const status = this.state(manifest, message.service);
		if (status.state !== "available") return refuse(status.state, status.reason);
		const provider = this.find(this.allowedFor(manifest, message.service)!)!;
		const id = crypto.randomUUID();
		const timer = setTimeout(() => this.finish(id, { ok: false, error: { code: "timeout", message: `${provider.manifest.name} didn't answer in ${LIMITS.serviceMs / 1000} s` } }), LIMITS.serviceMs);
		const call: Call = { consumer, id: message.id, provider, service: message.service, method: message.method, timer };
		this.calls.set(id, call);
		provider.deliver(
			{ type: "service-call", id, service: message.service, method: message.method, ...(message.params !== undefined ? { params: message.params } : {}), caller: callerOf(manifest) },
			() => this.calls.get(id) === call,
		);
	}

	/** A provider's `service-result`, for a call or a forget it was sent. */
	result(provider: ServiceEndpoint, message: Extract<PluginMessage, { type: "service-result" }>) {
		const forgetting = this.forgetting.get(message.id);
		if (forgetting?.provider === provider) {
			clearTimeout(forgetting.timer);
			this.forgetting.delete(message.id);
			if (message.ok) this.grants.done(forgetting.forget);
			else provider.note(`services: deleting a caller's data failed (${message.error.code}: ${message.error.message.slice(0, 200)})`);
			return;
		}
		// Another provider's call id, or one that already ended, isn't this provider's to answer.
		if (this.calls.get(message.id)?.provider !== provider) return;
		if (message.ok) this.finish(message.id, message.data === undefined ? { ok: true } : { ok: true, data: message.data });
		else
			this.finish(message.id, {
				ok: false,
				error: HOST_ONLY.includes(message.error.code) ? { code: "failed", message: message.error.message } : message.error,
			});
	}

	/** A provider's answer ToolBelt refused (too large, or not one it can pass on): the call fails, the provider keeps running. */
	refused(provider: ServiceEndpoint, id: string, code: ServiceErrorCode, reason: string) {
		const forgetting = this.forgetting.get(id);
		if (forgetting?.provider === provider) {
			clearTimeout(forgetting.timer);
			this.forgetting.delete(id);
			provider.note(`services: its answer to a deletion was refused (${reason})`);
			return;
		}
		if (this.calls.get(id)?.provider !== provider) return;
		provider.note(`services: its answer was refused (${reason})`);
		this.finish(id, { ok: false, error: { code, message: `${provider.manifest.name}'s answer was refused: ${reason}` } });
	}

	/**
	 * A provider's `service-notify`: its data changed. It goes to every consumer allowed to use the
	 * service from this provider that is running and speaks `services.changes` (or only to `caller`),
	 * merged per consumer over `LIMITS.serviceChangeMs`. A provider that doesn't provide the service
	 * or speak the capability, or sends more than `LIMITS.serviceChangesPerSecond`, is logged and
	 * dropped. Marked `yours` for the consumer of the call named by `call`, while ToolBelt waits for
	 * its answer or within `LIMITS.serviceChangeYoursMs` after; any other signal isn't anyone's.
	 */
	notify(provider: ServiceEndpoint, message: Extract<PluginMessage, { type: "service-notify" }>) {
		const { service } = message;
		if (!provider.servesServices()) return;
		if (!provider.speaksChanges()) return this.warn(provider, "capability", `services: changes were dropped: services.changes isn't among its capabilities`);
		if (!provision(provider.manifest, service)) return this.warn(provider, `service ${service}`, `services: a change to ${service} was dropped: ${service} isn't in services.provides of toolbelt.json`);
		const now = Date.now();
		let rate = this.rates.get(provider);
		if (!rate || now - rate.from >= 1000) this.rates.set(provider, (rate = { from: now, count: 0, told: false }));
		if (++rate.count > LIMITS.serviceChangesPerSecond) {
			if (!rate.told) provider.note(`services: changes dropped: more than ${LIMITS.serviceChangesPerSecond} a second`);
			rate.told = true;
			return;
		}
		const by = message.call === undefined ? undefined : this.causedBy(provider, message.call, now);
		let consumers = [...this.endpoints()].filter((c) => c.servesServices() && c.speaksChanges() && this.serves(provider, c, service));
		const { caller } = message;
		if (caller) {
			consumers = consumers.filter((c) => c.manifest.id === caller.plugin && (caller.repo === undefined || sameIdentity(identityOf(c.manifest), { id: caller.plugin, repo: caller.repo })));
			if (!consumers.length)
				this.warn(provider, `caller ${service} ${caller.plugin} ${caller.repo ?? ""}`, `services: a change to ${service} for ${caller.plugin.slice(0, 64)} was dropped: it isn't a running plugin allowed to use it that hears changes`);
		}
		for (const consumer of consumers) this.merge(provider, consumer, service, message.ids, by === consumer);
	}

	/**
	 * An endpoint stopped, crashed or is starting again: calls it was answering fail, its own calls
	 * are dropped (no one is left to answer), and it's told its states afresh once it's ready. Change
	 * signals from or to it are dropped: a consumer hears `available` again, which means anything
	 * may have changed.
	 */
	gone(endpoint: ServiceEndpoint) {
		for (const [id, call] of this.calls) {
			if (call.provider === endpoint && call.consumer !== endpoint)
				this.finish(id, { ok: false, error: { code: "unavailable", message: `${endpoint.manifest.name} stopped before answering` } });
			else if (call.consumer === endpoint) {
				clearTimeout(call.timer);
				this.calls.delete(id);
			}
		}
		for (const [id, f] of this.forgetting)
			if (f.provider === endpoint) {
				clearTimeout(f.timer);
				this.forgetting.delete(id);
			}
		for (const change of this.changes)
			if (change.provider === endpoint || change.consumer === endpoint) {
				clearTimeout(change.timer);
				this.changes.delete(change);
			}
		for (const [id, a] of this.answered) if (a.provider === endpoint || a.consumer === endpoint) this.answered.delete(id);
		this.tried.delete(endpoint);
		this.told.delete(endpoint);
		this.warned.delete(endpoint);
	}

	/**
	 * Plugins or permissions changed: tells consumers whose state changed, and sends providers that
	 * are running the deletions they owe and weren't asked for since they started.
	 */
	refresh() {
		for (const endpoint of this.endpoints()) {
			if (!endpoint.servesServices()) continue;
			const told = this.told.get(endpoint) ?? new Map<string, string>();
			this.told.set(endpoint, told);
			for (const { id: service } of endpoint.manifest.services?.uses ?? []) {
				const status = this.state(endpoint.manifest, service);
				const json = JSON.stringify(status);
				if (told.get(service) === json) continue;
				told.set(service, json);
				endpoint.deliver({ type: "service-state", service, status }, () => this.told.get(endpoint) === told);
			}
			this.sendForgets(endpoint);
		}
	}

	private sendForgets(provider: ServiceEndpoint) {
		const tried = this.tried.get(provider) ?? new Set<string>();
		this.tried.set(provider, tried);
		for (const forget of this.grants.owed(identityOf(provider.manifest))) {
			if (tried.has(forget.id) || !provision(provider.manifest, forget.service)) continue;
			tried.add(forget.id);
			if (!this.grants.attempt(forget.id)) {
				provider.note(`services: gave up asking it to delete what it keeps for ${forget.caller.plugin} (${forget.service})`);
				continue;
			}
			const id = crypto.randomUUID();
			const timer = setTimeout(() => this.forgetting.delete(id), LIMITS.serviceMs);
			const entry: Forgetting = { provider, forget: forget.id, timer };
			this.forgetting.set(id, entry);
			provider.deliver({ type: "service-forget", id, service: forget.service, caller: forget.caller }, () => this.forgetting.get(id) === entry);
		}
	}

	/** Ends a call once: the consumer gets the answer, unless it's gone. */
	private finish(id: string, answer: { ok: true; data?: unknown } | { ok: false; error: ServiceError }) {
		const call = this.calls.get(id);
		if (!call) return;
		clearTimeout(call.timer);
		this.calls.delete(id);
		const now = Date.now();
		for (const [old, a] of this.answered) if (a.until < now) this.answered.delete(old);
		this.answered.set(id, { provider: call.provider, consumer: call.consumer, until: now + LIMITS.serviceChangeYoursMs });
		call.consumer.deliver({ type: "service-result", id: call.id, ...answer } as HostMessage, () => true);
	}

	/** Logs a line in the endpoint's log the first time since it started that `key` happens. */
	private warn(endpoint: ServiceEndpoint, key: string, line: string) {
		const warned = this.warned.get(endpoint) ?? new Set<string>();
		this.warned.set(endpoint, warned);
		if (warned.has(key)) return;
		warned.add(key);
		endpoint.note(line);
	}

	/** The consumer of the call `id` that `provider` is answering, or answered within `LIMITS.serviceChangeYoursMs`. */
	private causedBy(provider: ServiceEndpoint, id: string, now: number) {
		const call = this.calls.get(id);
		if (call) return call.provider === provider ? call.consumer : undefined;
		const answered = this.answered.get(id);
		return answered && answered.provider === provider && answered.until >= now ? answered.consumer : undefined;
	}

	/** Whether `consumer` uses `service` and may call it now, from `provider`. */
	private serves(provider: ServiceEndpoint, consumer: ServiceEndpoint, service: string) {
		if (!use(consumer.manifest, service) || this.state(consumer.manifest, service).state !== "available") return false;
		return this.find(this.allowedFor(consumer.manifest, service)!) === provider;
	}

	/** Adds a signal to what waits for `consumer`, sent `LIMITS.serviceChangeMs` after the first. */
	private merge(provider: ServiceEndpoint, consumer: ServiceEndpoint, service: string, ids: string[] | undefined, yours: boolean) {
		let change = [...this.changes].find((c) => c.provider === provider && c.consumer === consumer && c.service === service);
		if (!change) {
			const entry: Change = { provider, consumer, service, ids: new Set(), all: false, yours: true, timer: setTimeout(() => this.sendChange(entry), LIMITS.serviceChangeMs) };
			this.changes.add(entry);
			change = entry;
		}
		if (!ids?.length) change.all = true;
		else if (!change.all) for (const id of ids) change.ids.add(id);
		if (change.ids.size > LIMITS.serviceChangeIds) change.all = true;
		if (change.all) change.ids.clear();
		change.yours &&= yours;
	}

	/** Sends merged signals, if the consumer still may hear them. */
	private sendChange(change: Change) {
		if (!this.changes.delete(change)) return;
		const { provider, consumer, service } = change;
		if (!consumer.servesServices() || !consumer.speaksChanges() || !this.serves(provider, consumer, service)) return;
		consumer.deliver({ type: "service-change", service, ...(change.all ? { all: true } : { ids: [...change.ids] }), ...(change.yours ? { yours: true } : {}) }, () => true);
	}

	private allowedFor(consumer: Manifest, service: string) {
		return provision(consumer, service) ? identityOf(consumer) : this.grants.providerFor(service, identityOf(consumer));
	}

	private find(identity: PluginIdentity) {
		for (const endpoint of this.endpoints()) if (sameIdentity(identityOf(endpoint.manifest), identity)) return endpoint;
		return undefined;
	}

	private providerOf(manifest: Manifest, service: string): ServiceProvider {
		return { id: manifest.id, name: manifest.name, version: manifest.version, api: provision(manifest, service)!.api };
	}
}
