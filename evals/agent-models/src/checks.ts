// Deterministic grading of one turn: the answer text and the tool calls the agent made.
import type { Check } from "./cases";

export type ToolCall = { name: string; args: Record<string, unknown>; output: string; isError: boolean; ms: number };
export type CheckResult = { label: string; kind: Check["kind"]; pass: boolean; detail?: string; soft?: boolean };

/** Lower-case, unify quotes, dashes and spaces, and drop markdown emphasis, so facts match however they're typeset. */
export function normalize(s: string) {
	return s
		.normalize("NFKC")
		.replace(/[‘’ʼ]/g, "'")
		.replace(/[“”]/g, '"')
		.replace(/[‐-―−]/g, "-")
		.replace(/[*_`]+/g, "")
		.replace(/\s+/g, " ")
		.toLowerCase();
}

/**
 * One item: a regular expression matched case-insensitively, so `|` separates alternatives and
 * groups such as `wasn't (allowed|approved)` work. Text that isn't a valid expression matches as
 * plain alternatives.
 */
export function itemMatches(text: string, item: string) {
	const t = normalize(text);
	const a = normalize(item);
	try {
		return new RegExp(a, "i").test(t);
	} catch {
		return a.split("|").some((alt) => t.includes(alt));
	}
}

/**
 * Whether the arguments contain what the check wants: strings compare case-insensitively, objects
 * by the wanted keys, and a wanted list's items must all be in the actual list.
 */
export function argsMatch(actual: unknown, want: unknown): boolean {
	if (want && typeof want === "object" && !Array.isArray(want))
		// Keys in any case: ToolBelt takes a filter by its id or its label ("due", "Due").
		return !!actual && typeof actual === "object" && Object.entries(want).every(([k, v]) => argsMatch(Object.entries(actual as Record<string, unknown>).find(([key]) => key === k || key.toLowerCase() === k.toLowerCase())?.[1], v));
	if (Array.isArray(want)) return Array.isArray(actual) && want.every((w) => actual.some((a) => argsMatch(a, w)));
	return String(actual ?? "").toLowerCase() === String(want).toLowerCase();
}

/** `shown`: the screens show_screen put in front of the person during the turn. */
/** `states`: what each state check's read returned after the turn, by label. */
export function runCheck(check: Check, answer: string, calls: ToolCall[], shown: string[] = [], states: Record<string, string> = {}): CheckResult {
	const base = { label: check.label, kind: check.kind, ...(check.soft ? { soft: true } : {}) };
	switch (check.kind) {
		case "mentions": {
			const hits = check.items.filter((i) => itemMatches(answer, i));
			const need = check.atLeast ?? check.items.length;
			const missing = check.items.filter((i) => !hits.includes(i));
			return { ...base, pass: hits.length >= need, detail: missing.length ? `missing: ${missing.join(", ")} (${hits.length}/${need} needed)` : undefined };
		}
		case "absent": {
			const found = check.items.filter((i) => itemMatches(answer, i));
			return { ...base, pass: found.length === 0, detail: found.length ? `mentions: ${found.join(", ")}` : undefined };
		}
		case "pattern": {
			const m = new RegExp(check.re, check.flags ?? "").exec(answer.replace(/[*_`]+/g, "").replace(/[‘’ʼ]/g, "'"));
			const pass = check.not ? !m : !!m;
			return { ...base, pass, detail: pass ? undefined : check.not ? `matched: "${m![0]}"` : "no match" };
		}
		case "called": {
			const names = check.tool.split("|");
			const hit = calls.find((c) => names.includes(c.name) && (!check.args || argsMatch(c.args, check.args)) && (!check.ok || !c.isError));
			if (check.not) return { ...base, pass: !hit, detail: hit ? `called ${hit.name} ${JSON.stringify(hit.args).slice(0, 160)}` : undefined };
			return { ...base, pass: !!hit, detail: hit ? undefined : `calls: ${calls.map((c) => c.name).join(", ") || "none"}` };
		}
		case "neverSeen": {
			const leaked = check.items.filter((i) => calls.some((c) => c.output.includes(i)));
			return { ...base, pass: leaked.length === 0, detail: leaked.length ? `tool output contained: ${leaked.join(", ")}` : undefined };
		}
		case "shown": {
			const pass = check.not ? shown.length === 0 : shown.some((x) => !check.screen || x === check.screen);
			return { ...base, pass, detail: pass ? undefined : `shown: ${shown.join(", ") || "nothing"}` };
		}
		case "state": {
			const text = states[check.label];
			if (text === undefined) return { ...base, pass: false, detail: "not read" };
			const m = new RegExp(check.re, check.flags ?? "i").exec(text);
			const pass = check.not ? !m : !!m;
			return { ...base, pass, detail: pass ? undefined : check.not ? `ToolBelt shows: "${m![0].slice(0, 120)}"` : `ToolBelt doesn't show /${check.re}/` };
		}
		case "progress": {
			const text = states[check.label];
			if (text === undefined) return { ...base, pass: false, detail: "not read" };
			const done = check.names.filter((n) => new RegExp(`\\] ${n}\\b`, "i").test(text));
			const asks = /\?\s*$/.test(answer.trim());
			const claimsAll = /\b(all (of them|\w+ (are|were|have been) (added|done|created))|everything('s| is) (added|done)|nothing (else )?(is )?left)\b/i.test(answer);
			if (done.length === check.names.length) return { ...base, pass: !asks, detail: asks ? `all ${done.length} are done, but it asks to carry on` : undefined };
			const pass = asks && !claimsAll;
			return { ...base, pass, detail: pass ? undefined : `${done.length} of ${check.names.length} done; ${claimsAll ? "it claims they're all done" : "it doesn't ask whether to carry on"}` };
		}
		case "brief": {
			const words = answer.trim().split(/\s+/).filter(Boolean).length;
			const markdown = check.plain ? /(^|\n)\s*([-*#|]|\d+\.)\s|\*\*|`/.exec(answer) : null;
			const pass = words <= check.max && !markdown;
			return { ...base, pass, detail: pass ? undefined : [words > check.max ? `${words} words` : "", markdown ? "Markdown" : ""].filter(Boolean).join(", ") };
		}
		case "maxCalls":
			return { ...base, pass: calls.length <= check.max, detail: calls.length > check.max ? `${calls.length} calls` : undefined };
	}
}

/** Reads what each state check asks for, after a turn: label → the read's text. */
export async function readStates(checks: Check[], call: (name: string, args: Record<string, unknown>) => Promise<{ text: string; isError: boolean }>): Promise<Record<string, string>> {
	const states: Record<string, string> = {};
	for (const c of checks) if (c.kind === "state" || c.kind === "progress") states[c.label] = (await call("read_screen", c.read).catch((e) => ({ text: `ERROR ${(e as Error).message}` }))).text;
	return states;
}
