// An approval preview's structured summary (`PreviewSummary`, docs/plugins.md "Approval
// previews") in words: what agents are told the person was shown, and the prose the SDK sends a
// host that can't draw summaries.
import type { PreviewSummary, SummaryChange, SummaryChoice, SummarySubject } from "./protocol";

const one = (s: string) => s.replace(/\s*\n+\s*/g, " ⏎ ").trim();

/** "#12 Milk", or the title alone. */
export const subjectText = (s: SummarySubject) => (s.ref ? `${s.ref} ${s.title}` : s.title);

/** "Workflow → Settled", "+ Label: Couldn't", "− Child of: #78 Safeway". */
export function changeText(c: SummaryChange): string {
	const to = c.to !== undefined ? one(c.to) : "";
	if (c.kind === "add") return `+ ${c.field}${to ? `: ${to}` : ""}`;
	if (c.kind === "remove") return `− ${c.field}${to ? `: ${to}` : ""}`;
	return `${c.field} → ${to || "nothing"}`;
}

/** "#147 has 5 tasks under it. What happens to them? → Keep them (…): #148 Maple syrup; …". */
export function choiceText(c: SummaryChoice): string {
	const items = (c.items ?? []).map((i) => `${i.ref ? `${i.ref} ` : ""}${i.title}${i.suffix ? ` (${i.suffix.text})` : ""}`);
	const list = items.length ? `: ${items.join("; ")}${c.more ? `; and ${c.more} more` : ""}` : "";
	return `${one(c.question)} → ${one(c.answer)}${c.description ? ` (${one(c.description).replace(/\.$/, "")})` : ""}${list}`;
}

/**
 * The summary as lines: "Settle #79 Milk", the changes, and the scope. One line per subject when
 * there are several (at most 10, then a count).
 */
export function summaryLines(s: PreviewSummary): string[] {
	const names = s.subjects.slice(0, 10).map(subjectText);
	const more = s.subjects.length - names.length;
	const head = s.subjects.length === 1 ? `${s.verb}: ${names[0]}` : s.subjects.length ? `${s.verb}: ${s.subjects.length} ${s.noun ?? "items"} (${names.join("; ")}${more ? `; and ${more} more` : ""})` : s.verb;
	return [head, ...(s.choices ?? []).map(choiceText), ...s.changes.map(changeText), ...(s.scope ? [one(s.scope)] : [])];
}

/** The summary as light Markdown prose, for a host that shows only a preview's text. */
export function summaryMarkdown(s: PreviewSummary): string {
	const [head, ...rest] = summaryLines(s);
	return [`**${head}**`, ...rest.map((l) => `- ${l}`)].join("\n");
}
