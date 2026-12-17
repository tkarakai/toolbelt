// Calls ToolBelt's tools in one eval world, by hand: for seeing what a model would read.
// bun src/call.ts [--meaning] '<tool> <json args>' …   (the person allows everything; OnTrack allows acting)
// --meaning: OnTrack with Find by meaning through Retrieval (world.ts).
import { openWorld } from "./world";

const meaning = process.argv.includes("--meaning");
const w = await openWorld({ access: { ontrack: "act" }, answer: { allow: true, duration: "session" }, meaning });
try {
	for (const step of process.argv.slice(2).filter((a) => a !== "--meaning")) {
		const [, tool, json] = step.match(/^(\S+)\s*(.*)$/s) ?? [];
		const t0 = Date.now();
		const r = await w.call(tool!, json ? JSON.parse(json) : {});
		console.log(`\n>>> ${step}\n[${r.isError ? "ERROR, " : ""}${r.text.length} chars, ${Date.now() - t0} ms]\n${r.text}`);
	}
} finally {
	await w.stop();
}
process.exit(0);
