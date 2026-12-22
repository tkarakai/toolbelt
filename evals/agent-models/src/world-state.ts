// What World holds, as a few plain lines a check can match: one per person or thing, one per
// arrangement with who is in its roles, its dates and its terms in words, one per event. Read through
// ToolBelt's own tools after a conversation, as a fresh reader would, so it shows what the person
// would find on their screens.
//
//   THING Summit Bank | Organization | notes=
//   ARR Summit Visa | kind=Credit card | Issuer=Summit Bank; Cardholder=Me | starts=none renews=none ends=none | TERMS Credit line: …; Interest rate: … | HIST Summit Bank; Me | notes=
//   EVENT Oil change · …

type Call = (name: string, args: Record<string, unknown>) => Promise<{ text: string; isError: boolean }>;

/** A screen's rows with their indented details, by the row's first line. */
function rows(text: string): { head: string; body: string[] }[] {
	const out: { head: string; body: string[] }[] = [];
	let at: { head: string; body: string[] } | null = null;
	for (const line of text.split("\n")) {
		if (/^- .*\{id: [^}]+\}(?: \(actions: .*\))?\s*$/.test(line)) out.push((at = { head: line.slice(2), body: [] }));
		else if (/^(#|\(|Row actions|Columns)/.test(line)) at = null;
		else if (at && /^\s{2,}\S/.test(line)) at.body.push(line.trim());
	}
	return out;
}

const field = (body: string[], id: string) => {
	const line = body.find((l) => l.includes(` [${id}] (`));
	const value = line?.slice(line.lastIndexOf("): ") + 3).trim();
	return !value || value === "(empty)" ? "" : value;
};

/** Reads every page of a screen with its rows' details. */
async function readAll(call: Call, screen: string): Promise<string> {
	let text = "";
	for (let offset = 0; offset < 2000; offset += 100) {
		const r = await call("read_screen", { plugin: "world", screen, details: true, max_rows: 100, ...(offset ? { offset } : {}) });
		if (r.isError) return `${text}\nERROR ${r.text}`;
		text += `${r.text}\n`;
		if (!/more rows?|offset: \d+/i.test(r.text.split("\n").slice(-6).join("\n"))) break;
	}
	return text;
}

export async function worldSnapshot(call: Call): Promise<string> {
	const lines: string[] = [];
	const things = await readAll(call, "things");
	if (things.includes("\nERROR ")) lines.push(`ERROR things: ${things.split("\nERROR ")[1]!.split("\n")[0]}`);
	for (const r of rows(things)) {
		const [name, kind] = r.head.replace(/\s*\{id: [^}]+\}.*$/, "").split(" · ");
		lines.push(`THING ${name!.replace(/ \[You\]$/, "").trim()} | ${kind?.trim() ?? ""} | notes=${field(r.body, "notes").replace(/\s+/g, " ")}`);
	}
	const arrangements = await readAll(call, "arrangements");
	if (arrangements.includes("\nERROR ")) lines.push(`ERROR arrangements: ${arrangements.split("\nERROR ")[1]!.split("\n")[0]}`);
	for (const r of rows(arrangements)) {
		const title = r.head.replace(/\s*\{id: [^}]+\}.*$/, "").split(" · ")[0]!.trim();
		const roles = r.body
			.map((l) => /^- (.+?) \[(?:role|share)\d\] \(/.exec(l))
			.filter((m): m is RegExpExecArray => !!m)
			.map((m) => `${m[1]}=${field(r.body, /\[((?:role|share)\d)\]/.exec(m[0])![1]!) || "nobody"}`);
		const from = r.body.findIndex((l) => l.startsWith("In words"));
		const terms: string[] = [];
		if (from >= 0) for (const l of r.body.slice(from + 1)) {
			if (/^(Payments|Reminders|Dates & history|What happened|Actions:|List |Balance|Documents|Tasks)/.test(l) || l.startsWith("- ")) break;
			terms.push(l);
		}
		const hist: string[] = [];
		const h = r.body.findIndex((l) => l.startsWith("List Dates & history"));
		if (h >= 0) for (const l of r.body.slice(h + 1)) {
			if (!l.startsWith("- ")) break;
			hist.push(l.slice(2).replace(/\s*\{item: [^}]+\}\s*$/, ""));
		}
		lines.push(
			`ARR ${title} | kind=${field(r.body, "kind")} | ${roles.join("; ")} | starts=${field(r.body, "starts")} renews=${field(r.body, "renews")} ends=${field(r.body, "ends")} | TERMS ${terms.join("; ")} | HIST ${hist.join("; ")} | notes=${field(r.body, "notes").replace(/\s+/g, " ")}`,
		);
	}
	const events = await call("read_screen", { plugin: "world", screen: "events", max_rows: 100 });
	for (const r of rows(events.text)) lines.push(`EVENT ${r.head.replace(/\s*\{id: [^}]+\}.*$/, "")}`);
	return lines.join("\n");
}
