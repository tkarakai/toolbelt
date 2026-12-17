// The person's service permissions (docs/plugins.md, "Services"): which provider each plugin may
// use a service from, and what providers still owe a deletion ("forgets") for a caller that was
// removed with its data, or that the person stopped or moved to another provider with "also delete". Kept in `<profile>/services.json`, owner-only,
// replaced whole on each change; without a file (tests, preview) it lasts only while ToolBelt runs.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { SERVICE_ID, type ServiceCaller, type ServiceGrant } from "../shared/services";
import { syncPath } from "./durability";

/** A plugin as the person installed it: its id and its publisher's repository (`local` for unpublished ones). */
export type PluginIdentity = { id: string; repo: string };

/** A deletion a provider owes: everything it keeps for `caller` under `service`. */
export type ServiceForget = {
	id: string;
	service: string;
	provider: PluginIdentity;
	caller: ServiceCaller;
	/** Times it was sent without an answer that it's done; dropped after `FORGET_ATTEMPTS`. */
	attempts: number;
	at: number;
};

/** A provider that doesn't confirm a forget after this many starts is no longer asked. */
export const FORGET_ATTEMPTS = 3;
/** At most this many grants and forgets are kept; the oldest forgets go first past it. */
const MAX_ENTRIES = 1024;

/** Repositories compare without case, as GitHub's do. */
export const sameIdentity = (a: PluginIdentity, b: PluginIdentity) => a.id === b.id && a.repo.toLowerCase() === b.repo.toLowerCase();

type Stored = { version: 1; grants: ServiceGrant[]; forgets: ServiceForget[] };

export class ServiceGrants {
	private grants: ServiceGrant[] = [];
	private forgets: ServiceForget[] = [];
	private listeners = new Set<() => void>();

	/** `file`: where they're kept; without it they last only while ToolBelt runs. */
	constructor(
		private readonly file?: string,
		private readonly now: () => number = Date.now,
	) {
		if (file) ({ grants: this.grants, forgets: this.forgets } = load(file));
	}

	/** Every grant, oldest first. */
	list(): ServiceGrant[] {
		return this.grants.map((g) => structuredClone(g));
	}

	/** The provider `consumer` may use `service` from, if the person allowed one. */
	providerFor(service: string, consumer: PluginIdentity): PluginIdentity | null {
		const grant = this.grants.find((g) => g.service === service && sameIdentity(g.consumer, consumer));
		return grant ? { ...grant.provider } : null;
	}

	/**
	 * Lets `consumer` use `service` from `provider`, replacing any provider it had for it. Returns
	 * the grant it replaced, if any. With `forget`, the provider it replaced (another one) owes
	 * deleting what it keeps for that caller, saved with the change.
	 */
	allow(service: string, consumer: PluginIdentity, provider: PluginIdentity, forget?: ServiceCaller): ServiceGrant | null {
		if (!SERVICE_ID.test(service)) throw new Error(`${service} isn't a service id`);
		const previous = this.take(service, consumer);
		if (this.grants.length >= MAX_ENTRIES) {
			if (previous) this.grants.push(previous);
			throw new Error("Too many service permissions");
		}
		this.grants.push({ service, consumer: { ...consumer }, provider: { ...provider }, at: this.now() });
		if (previous && forget && !sameIdentity(previous.provider, provider)) this.queue(service, previous.provider, forget);
		this.save();
		return previous;
	}

	/**
	 * Stops letting `consumer` use `service`. Returns the grant it removed, or null if there was none.
	 * With `forget`, its provider owes deleting what it keeps for that caller, saved with the change.
	 */
	revoke(service: string, consumer: PluginIdentity, forget?: ServiceCaller): ServiceGrant | null {
		const removed = this.take(service, consumer);
		if (removed && forget) this.queue(service, removed.provider, forget);
		if (removed) this.save();
		return removed;
	}

	/**
	 * A plugin was removed with its data: its grants go, providers it used owe deleting what they kept
	 * for it, and what it owed others is dropped (its data is gone). `name`: how callers saw it.
	 */
	removed(plugin: PluginIdentity & { name: string }) {
		const before = JSON.stringify([this.grants, this.forgets]);
		for (const grant of this.grants.filter((g) => sameIdentity(g.consumer, plugin)))
			if (!sameIdentity(grant.provider, plugin)) this.queue(grant.service, grant.provider, { plugin: plugin.id, name: plugin.name, repo: plugin.repo });
		this.grants = this.grants.filter((g) => !sameIdentity(g.consumer, plugin) && !sameIdentity(g.provider, plugin));
		this.forgets = this.forgets.filter((f) => !sameIdentity(f.provider, plugin));
		if (JSON.stringify([this.grants, this.forgets]) !== before) this.save();
	}

	/** Forgets `provider` still owes, oldest first. */
	owed(provider: PluginIdentity): ServiceForget[] {
		return this.forgets.filter((f) => sameIdentity(f.provider, provider)).map((f) => structuredClone(f));
	}

	/** A forget was just sent: counts the attempt. False when it was dropped instead (too many attempts). */
	attempt(id: string): boolean {
		const forget = this.forgets.find((f) => f.id === id);
		if (!forget) return false;
		if (forget.attempts >= FORGET_ATTEMPTS) {
			this.forgets = this.forgets.filter((f) => f !== forget);
			this.save();
			return false;
		}
		forget.attempts++;
		this.save();
		return true;
	}

	/** The provider confirmed a forget: it's done. */
	done(id: string) {
		const before = this.forgets.length;
		this.forgets = this.forgets.filter((f) => f.id !== id);
		if (this.forgets.length !== before) this.save();
	}

	/** Calls `listener` after every change; returns how to stop. */
	subscribe(listener: () => void) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private take(service: string, consumer: PluginIdentity) {
		const index = this.grants.findIndex((g) => g.service === service && sameIdentity(g.consumer, consumer));
		return index < 0 ? null : this.grants.splice(index, 1)[0]!;
	}

	private queue(service: string, provider: PluginIdentity, caller: ServiceCaller) {
		// One deletion per provider, service and caller is enough; a repeated one starts afresh.
		this.forgets = this.forgets.filter((f) => !(f.service === service && sameIdentity(f.provider, provider) && f.caller.plugin === caller.plugin && f.caller.repo.toLowerCase() === caller.repo.toLowerCase()));
		this.forgets.push({ id: crypto.randomUUID(), service, provider: { ...provider }, caller: { ...caller }, attempts: 0, at: this.now() });
		if (this.forgets.length > MAX_ENTRIES) this.forgets.splice(0, this.forgets.length - MAX_ENTRIES);
	}

	private save() {
		if (this.file) {
			mkdirSync(dirname(this.file), { recursive: true });
			const temporary = `${this.file}.${process.pid}.tmp`;
			const stored: Stored = { version: 1, grants: this.grants, forgets: this.forgets };
			writeFileSync(temporary, JSON.stringify(stored, null, "\t") + "\n", { mode: 0o600 });
			chmodSync(temporary, 0o600);
			syncPath(temporary);
			renameSync(temporary, this.file);
			syncPath(dirname(this.file));
		}
		for (const listener of this.listeners)
			try {
				listener();
			} catch (error) {
				console.error(`services: ${(error as Error).message}`);
			}
	}
}

const identity = (v: unknown): v is PluginIdentity =>
	!!v && typeof v === "object" && typeof (v as PluginIdentity).id === "string" && typeof (v as PluginIdentity).repo === "string";

/** Reads the file; entries that don't hold together are left out, and an unreadable file keeps nothing (and says so). */
function load(file: string): Omit<Stored, "version"> {
	if (!existsSync(file)) return { grants: [], forgets: [] };
	try {
		const stored = JSON.parse(readFileSync(file, "utf8")) as Partial<Stored>;
		if (stored?.version !== 1) throw new Error(`version ${String(stored?.version)} isn't one this ToolBelt reads`);
		const grants = (Array.isArray(stored.grants) ? stored.grants : []).filter(
			(g) => !!g && typeof g.service === "string" && SERVICE_ID.test(g.service) && identity(g.consumer) && identity(g.provider) && typeof g.at === "number",
		);
		const forgets = (Array.isArray(stored.forgets) ? stored.forgets : []).filter(
			(f) =>
				!!f &&
				typeof f.id === "string" &&
				typeof f.service === "string" &&
				SERVICE_ID.test(f.service) &&
				identity(f.provider) &&
				!!f.caller &&
				typeof f.caller.plugin === "string" &&
				typeof f.caller.name === "string" &&
				typeof f.caller.repo === "string" &&
				typeof f.attempts === "number" &&
				typeof f.at === "number",
		);
		return { grants: grants.slice(0, MAX_ENTRIES), forgets: forgets.slice(-MAX_ENTRIES) };
	} catch (error) {
		console.error(`services: ignoring ${file}: ${(error as Error).message}`);
		return { grants: [], forgets: [] };
	}
}
