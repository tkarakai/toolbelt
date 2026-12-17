// The service broker (capability `services`; docs/plugins.md, "Services"). A plugin calls a service
// its manifest `uses`; ToolBelt picks the provider the person allowed it to use, passes the call on
// with the caller's identity (its own, never the caller's say) and a call id of its own, and passes
// the answer back. It tells consumers whether they can call each service now, asks providers to
// delete what they keep for callers that went, and contains every failure to the call it belongs to.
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
	 * An endpoint stopped, crashed or is starting again: calls it was answering fail, its own calls
	 * are dropped (no one is left to answer), and it's told its states afresh once it's ready.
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
		this.tried.delete(endpoint);
		this.told.delete(endpoint);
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
		call.consumer.deliver({ type: "service-result", id: call.id, ...answer } as HostMessage, () => true);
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
