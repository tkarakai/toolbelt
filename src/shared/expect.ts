// An agent's field change made from a value it read (docs/agent-interface.md, "Old values";
// capability `agent.field-expect`, docs/plugins.md): whether a form field still holds that value,
// and the change re-based on the field as it is now. Shared by the host, which checks an agent's
// `old_values` against its acting copy, and the SDK, which checks again against a fresh render
// just before the plugin's handler runs.
import type { Field } from "./protocol";

/** The capability: the host sends `expect` with agents' field events, and the SDK checks it. */
export const FIELD_EXPECT = "agent.field-expect";

/**
 * What an agent's field event was made from: the field's whole `value` as the agent's acting copy
 * showed it. For a tags field, `keys` are the tags the change sets: only theirs must still match,
 * and the field's other tags are kept as they are when it runs.
 */
export type FieldExpect = { value: unknown; keys?: string[] };

type Tag = { key: string; value?: string };
const tagsOf = (v: unknown): Tag[] =>
	Array.isArray(v)
		? v
				.filter((t): t is Tag => !!t && typeof t === "object" && typeof (t as Tag).key === "string")
				.map((t) => ({ key: t.key, ...(typeof t.value === "string" ? { value: t.value } : {}) }))
		: [];
/** A tags value as a sorted set of its tags (only `keys`' tags when given), values trimmed. */
const tagSet = (v: unknown, keys?: string[]) => [...new Set(tagsOf(v).filter((t) => !keys || keys.includes(t.key)).map((t) => `${t.key}\0${(t.value ?? "").trim()}`))].sort().join("\n");

/** JSON with sorted keys, where missing, null and "" read alike and text is trimmed. */
function canonical(v: unknown): string {
	if (v === undefined || v === null || v === "") return "null";
	if (typeof v === "string") return JSON.stringify(v.trim());
	if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
	if (typeof v === "object") {
		const o = v as Record<string, unknown>;
		return `{${Object.keys(o)
			.filter((k) => o[k] !== undefined)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
			.join(",")}}`;
	}
	return JSON.stringify(v);
}

/**
 * Whether two values of `field` are the same: a tags field's as sets of tags (only `keys`' tags
 * when given), any other as canonical JSON (missing, null and "" alike, text trimmed).
 */
export function sameFieldValue(field: Pick<Field, "type">, a: unknown, b: unknown, keys?: string[]): boolean {
	if (field.type === "tags") return tagSet(a, keys) === tagSet(b, keys);
	return canonical(a) === canonical(b);
}

/**
 * Whether `current` still holds what the change was made from (`expect`), and if so the value to
 * apply: `value` itself, or for a tags field with `keys` whose other tags changed meanwhile, those
 * other tags as they are now with the change's tags of `keys`.
 */
export function checkExpect(field: Pick<Field, "type">, expect: FieldExpect, value: unknown, current: unknown): { value: unknown } | { conflict: true } {
	if (!sameFieldValue(field, expect.value, current, expect.keys)) return { conflict: true };
	if (field.type !== "tags" || !expect.keys || sameFieldValue(field, expect.value, current)) return { value };
	const keys = expect.keys;
	return { value: [...tagsOf(current).filter((t) => !keys.includes(t.key)), ...tagsOf(value).filter((t) => keys.includes(t.key))] };
}

/** Whether `expect` has the shape the protocol gives it. */
export function isFieldExpect(v: unknown): v is FieldExpect {
	if (!v || typeof v !== "object" || Array.isArray(v) || !Object.hasOwn(v, "value")) return false;
	const keys = (v as { keys?: unknown }).keys;
	return keys === undefined || (Array.isArray(keys) && keys.length <= 256 && keys.every((k) => typeof k === "string"));
}
