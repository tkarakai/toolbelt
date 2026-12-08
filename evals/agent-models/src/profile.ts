// An oMLX profile for the Direct agent, made the same way every time: a named set of a model's
// settings (sampling, speculative decoding) that oMLX serves as a model of its own, so the base
// model's settings stay as the person has them. It answers to "<model>:<api name>"; a profile with
// load-time settings (speculative decoding) reloads the model when requests switch between the two.
//   bun src/profile.ts show   <model>
//   bun src/profile.ts set    <model> <api name> '<settings json>'   creates or replaces it
//   bun src/profile.ts remove <model> <api name>
// The profiles tried and what they measured are in the README (oMLX settings).
import { OMLX_KEY, OMLX_URL } from "./omlx";

const [command, model, name, json] = process.argv.slice(2);
const headers = { authorization: `Bearer ${OMLX_KEY}`, "content-type": "application/json" };
const api = async (method: string, path: string, body?: unknown) => {
	const r = await fetch(`${OMLX_URL}/admin/api/models/${encodeURIComponent(model!)}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
	const text = await r.text();
	if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 400)}`);
	return text ? JSON.parse(text) : {};
};
type Profile = { name: string; api_name?: string; display_name?: string; expose_as_model?: boolean; settings: Record<string, unknown> };
const profiles = async () => ((await api("GET", "/profiles")).profiles ?? []) as Profile[];

if (!model || !["show", "set", "remove"].includes(command ?? "")) {
	console.error("usage: bun src/profile.ts show|set|remove <model> [api name] ['<settings json>']");
	process.exit(2);
}
if (command === "show") {
	for (const p of await profiles()) console.log(`${p.api_name ?? p.name}${p.expose_as_model ? " (served as a model)" : ""}: ${JSON.stringify(p.settings)}`);
} else {
	if (!name) throw new Error("Name the profile (its api name).");
	const existing = (await profiles()).find((p) => p.api_name === name || p.name === name);
	if (command === "remove") {
		if (existing) await api("DELETE", `/profiles/${encodeURIComponent(existing.name)}`);
		console.log(existing ? `removed ${name}` : `no profile ${name}`);
	} else {
		const settings = JSON.parse(json ?? "{}");
		const body = { name: existing?.name ?? name, display_name: name, api_name: name, description: "ToolBelt's Direct agent (evals/agent-models)", settings, expose_as_model: true };
		await api(existing ? "PUT" : "POST", existing ? `/profiles/${encodeURIComponent(existing.name)}` : "/profiles", body);
		console.log(`${existing ? "replaced" : "created"} ${name}: request it as model "${model}:${name}"`);
	}
}
