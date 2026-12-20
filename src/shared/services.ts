// Plugin services (capability `services`): one plugin provides a named service, others use it
// through ToolBelt, which passes each call along with the caller's identity, only for the pairs the
// person allowed. The host knows a service's id, API version and the people-facing words; what its
// methods mean belongs to the provider (docs/plugins.md, "Services").

/** A service id: lowercase letters, digits, dots and dashes, such as `retrieval`. */
export const SERVICE_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;
/** A method name: letters, digits, `.`, `_` and `-`, starting with a letter. */
export const SERVICE_METHOD = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
/** A provider's API version, `MAJOR.MINOR.PATCH`. */
export const SERVICE_API = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
/** The API version a consumer was written for, `MAJOR.MINOR` (or `MAJOR`). */
export const SERVICE_NEEDS = /^(0|[1-9]\d{0,5})(?:\.(0|[1-9]\d{0,5}))?$/;

/** A service the plugin provides (manifest `services.provides`). */
export type ServiceProvision = {
	id: string;
	/** Its API version, `MAJOR.MINOR.PATCH`: a new major breaks callers, a new minor adds to them. */
	api: string;
	/** What people call it, such as "Find by meaning" (at most 60 characters). */
	title: string;
	/** One or two sentences on what it does with what callers send (at most 300 characters). */
	description?: string;
};

/** A service the plugin uses (manifest `services.uses`). */
export type ServiceUse = {
	id: string;
	/**
	 * The API version it was written for, `MAJOR.MINOR` (or `MAJOR`): any provider with the same
	 * major and at least that minor serves it.
	 */
	api: string;
	/** Why it uses it, for the person deciding whether to allow it (at most 200 characters). */
	purpose: string;
};

export type ManifestServices = { provides?: ServiceProvision[]; uses?: ServiceUse[] };

/** Who is calling: set by ToolBelt, never by the caller. `repo` is its publisher's repository. */
export type ServiceCaller = { plugin: string; name: string; repo: string };

/**
 * Why a call failed. ToolBelt's own: `unavailable` (the provider isn't running, or none serves this
 * API), `unauthorized` (the person hasn't allowed this plugin to use a provider), `undeclared`
 * (the manifest doesn't list the service in `uses`), `busy` (too many calls waiting), `too-large`
 * (params or answer over `LIMITS.serviceBytes`), `timeout` (no answer in `LIMITS.serviceMs`). The
 * provider's: `invalid` (it refused the params), `unknown` (no such method), `failed`.
 */
export const SERVICE_ERRORS = ["unavailable", "unauthorized", "undeclared", "busy", "too-large", "timeout", "invalid", "unknown", "failed"] as const;
export type ServiceErrorCode = (typeof SERVICE_ERRORS)[number];
export type ServiceError = { code: ServiceErrorCode; message: string };

/**
 * What a provider says changed in a service's data (capability `services.changes`,
 * `ctx.services.notify`): the ids it reports (at most `LIMITS.serviceChangeIds`, each non-empty and
 * at most `LIMITS.serviceChangeIdLength` characters), or none for "anything may have changed".
 * Which ids a service reports is part of its contract.
 */
export type ServiceChangeNotice = { ids?: string[] };

/**
 * What a consumer hears changed in a service it uses (`onServiceChange`): ids to ask about again,
 * or `all` when anything may have changed (the provider sent no ids, or more changed than
 * `LIMITS.serviceChangeIds`). `yours`: every change in it was made while the provider answered a
 * call from this consumer, so it already knows. It carries no data: ask the provider for it.
 */
export type ServiceChange = { ids?: string[]; all?: true; yours?: true };

/** The provider serving a consumer: its plugin id and name, version and the API it provides. */
export type ServiceProvider = { id: string; name: string; version: string; api: string };

/**
 * Whether a plugin can use a service now. `available`: calls go to `provider`. `unauthorized`: a
 * provider is installed but the person hasn't allowed this plugin to use it. `unavailable`: none is
 * running or none serves the API it needs; `reason` says which, for people.
 */
export type ServiceState =
	| { state: "available"; provider: ServiceProvider }
	| { state: "unauthorized"; reason: string; provider: ServiceProvider }
	| { state: "unavailable"; reason: string };

/**
 * The person's permission for one plugin to use a service from one provider, bound to both
 * publishers: a plugin with the same id from another repository doesn't inherit it.
 */
export type ServiceGrant = {
	service: string;
	consumer: { id: string; repo: string };
	provider: { id: string; repo: string };
	/** When it was given (epoch ms). */
	at: number;
};

/** Whether a provider's API version serves a consumer written for `needs`: same major, at least that minor. */
export function apiServes(provided: string, needs: string): boolean {
	const p = SERVICE_API.exec(provided);
	const n = SERVICE_NEEDS.exec(needs);
	if (!p || !n) return false;
	return Number(p[1]) === Number(n[1]) && Number(p[2]) >= Number(n[2] ?? 0);
}

/** Why a manifest's `services` doesn't hold together, or null. */
export function servicesProblem(value: unknown): string | null {
	if (value === undefined) return null;
	if (!value || typeof value !== "object" || Array.isArray(value)) return "`services` must be an object";
	const { provides, uses, ...rest } = value as ManifestServices & Record<string, unknown>;
	if (Object.keys(rest).length) return `\`services\` takes only provides and uses (not ${Object.keys(rest)[0]})`;
	const text = (v: unknown, max: number) => typeof v === "string" && v.trim() !== "" && v.length <= max;
	for (const [key, list] of [["provides", provides], ["uses", uses]] as const) {
		if (list === undefined) continue;
		if (!Array.isArray(list) || list.length > 16) return `\`services.${key}\` must be a list of at most 16`;
		const ids = new Set<string>();
		for (const item of list as unknown[]) {
			const s = item as Record<string, unknown> | null;
			if (!s || typeof s !== "object" || typeof s.id !== "string" || !SERVICE_ID.test(s.id)) return `each of \`services.${key}\` needs an \`id\` of lowercase letters, digits, dots and dashes`;
			if (ids.has(s.id)) return `\`services.${key}\` lists ${s.id} twice`;
			ids.add(s.id);
			if (key === "provides") {
				if (typeof s.api !== "string" || !SERVICE_API.test(s.api)) return `\`services.provides\` ${s.id}: \`api\` must be MAJOR.MINOR.PATCH`;
				if (!text(s.title, 60)) return `\`services.provides\` ${s.id}: \`title\` is required (at most 60 characters)`;
				if (s.description !== undefined && !text(s.description, 300)) return `\`services.provides\` ${s.id}: \`description\` is at most 300 characters`;
			} else {
				if (typeof s.api !== "string" || !SERVICE_NEEDS.test(s.api)) return `\`services.uses\` ${s.id}: \`api\` must be MAJOR.MINOR (the version it was written for)`;
				if (!text(s.purpose, 200)) return `\`services.uses\` ${s.id}: \`purpose\` is required (at most 200 characters)`;
			}
		}
	}
	return null;
}
