// One isolated ToolBelt per conversation: the real plugin host and agent interface from the scenario
// harness, running the pinned OnTrack release with the seeded data, plus the generic `kit` (updates
// with secrets) and `vault` (hidden from agents) fixtures. The model reaches it the way Claude Code
// does: through the stdio shim (`toolbelt mcp`) and MCP. A `meaning` world runs the OnTrack release
// that finds tasks by meaning with the Retrieval release, allowed to use it and embedding through
// oMLX (the key in an in-memory secret store), and opens once OnTrack's search finds by meaning.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MemorySecretBackend, SecretStore, secretService } from "../../../src/bun/secrets";
import { ServiceGrants } from "../../../src/bun/service-grants";
import { treeText } from "../../../src/bun/agent/serialize";
import { OMLX_KEY, OMLX_URL } from "./omlx";
import pins from "../plugins.json";
import { McpAdapter } from "../../../test/agent-scenarios/adapters";
import { createWorld, FIXTURES, type World } from "../../../test/agent-scenarios/harness";
import type { Answer, PersonAction } from "../../../test/agent-scenarios/format";
import hostPackage from "../../../package.json";
import { seedOnTrack, type Seeded } from "./seed";
import { pluginDir, setup } from "./setup";

export type McpTool = { name: string; description?: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> };

export type EvalWorld = {
	world: World;
	seeded: Seeded;
	/** What the MCP server said at initialize. */
	server: { name: string; version: string; protocolVersion: string; instructions: string };
	tools: McpTool[];
	/** Calls a tool; the text is what the model reads. */
	call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
	person(action: PersonAction): Promise<void>;
	/** The audit log: every call the agent made, as ToolBelt saw it. */
	audit(): { operation: string; outcome: string; plugin?: string; screen?: string; detail?: string }[];
	/** Screens show_screen put in front of the person ("plugin/screen"), oldest first. */
	navigated: string[];
	stop(): Promise<void>;
};

export type WorldSetup = {
	/** Per-plugin access the person chose. OnTrack 0.14 declares none, so it is hidden unless allowed. */
	access?: Record<string, "none" | "read" | "act">;
	person?: PersonAction[];
	mode?: "interactive" | "autonomous";
	/** How the person answers show_screen's question whenever their screens ask (default: they don't answer). */
	answer?: Answer;
	/** OnTrack with Find by meaning: its release that uses Retrieval, and Retrieval allowed for it. */
	meaning?: boolean;
	/**
	 * World runs beside OnTrack, from the plugin folder EVAL_WORLD_DIR names (an extracted package of
	 * toolbelt-world): empty as a new person finds it, or with `seedWorld`'s changes made first.
	 */
	world?: "empty" | "household";
};

/** The World plugin folder a `world` setup runs. */
export const WORLD_DIR = process.env.EVAL_WORLD_DIR;

/** A search OnTrack answers by meaning once Retrieval has indexed the seeded tasks ("Book the offsite venue"). */
const MEANING_PROBE = "where the team retreat happens";

/** Secrets and service permissions for a meaning world: Retrieval has oMLX's key, and OnTrack may use it. */
async function meaningSetup() {
	const backend = new MemorySecretBackend();
	if (OMLX_KEY) await backend.set(secretService("retrieval", pins.retrieval.repo, null), "omlx/key", OMLX_KEY, "oMLX");
	const serviceGrants = new ServiceGrants();
	serviceGrants.allow("retrieval", { id: "ontrack", repo: pins["ontrack-meaning"].repo }, { id: "retrieval", repo: pins.retrieval.repo });
	return { secrets: new SecretStore(backend, null, () => {}), serviceGrants };
}

/** Waits until OnTrack's search lists tasks by meaning: Retrieval has embedded the tasks. Reads through the host, so the agent's audit log stays the agent's. */
async function meaningReady(world: World, ms = 120_000) {
	const surface = "screen:tasks";
	const instance = "eval:meaning-probe";
	world.host.open("ontrack", surface, instance, { search: MEANING_PROBE, filters: { "workflow-state": [] } });
	try {
		const until = Date.now() + ms;
		while (Date.now() < until) {
			const tree = world.host.snapshot("ontrack", surface, instance)?.tree;
			if (tree && /### By meaning\n- /.test(treeText(tree, { maxRows: 200 }).text)) return;
			await Bun.sleep(500);
		}
		throw new Error(`OnTrack's search found nothing by meaning within ${ms / 1000} s: is oMLX serving embeddinggemma-2-8bit?`);
	} finally {
		world.host.close("ontrack", surface, instance);
	}
}

function worldDir(): string {
	if (!WORLD_DIR || !existsSync(join(WORLD_DIR, "toolbelt.json"))) throw new Error("A world case needs EVAL_WORLD_DIR: the folder of an extracted toolbelt-world package.");
	return WORLD_DIR;
}

export async function openWorld(setupOpts: WorldSetup = {}, client = "agent-model-eval"): Promise<EvalWorld> {
	await setup();
	let seeded: Seeded | undefined;
	const meaning = setupOpts.meaning ? await meaningSetup() : undefined;
	const world = await createWorld(
		{ agents: true, access: { ontrack: "read", ...setupOpts.access } },
		{
			dirs: [...(meaning ? [pluginDir("ontrack-meaning"), pluginDir("retrieval")] : [pluginDir("ontrack")]), ...(setupOpts.world ? [worldDir()] : []), join(FIXTURES, "kit"), join(FIXTURES, "vault")],
			now: () => Date.now(),
			hostVersion: hostPackage.version,
			prepare: async (data) => {
				seeded = await seedOnTrack(data, Date.now(), meaning ? "ontrack-meaning" : "ontrack");
				// Retrieval embeds through the oMLX the evaluation uses.
				if (meaning && OMLX_URL !== "http://127.0.0.1:8000") {
					mkdirSync(join(data, "retrieval"), { recursive: true });
					writeFileSync(join(data, "retrieval", "settings.json"), JSON.stringify({ endpoint: OMLX_URL, model: "" }));
				}
			},
			...meaning,
		},
	);
	if (meaning)
		await meaningReady(world).catch(async (e) => {
			await world.stop();
			throw e;
		});
	// The person answers each question show_screen asks on their screens.
	const answered = new Set<string>();
	const answering = setupOpts.answer
		? setInterval(() => {
				for (const q of world.agents.core.state().approvals) {
					if (answered.has(q.id)) continue;
					answered.add(q.id);
					world.agents.handle({ operation: "answer", id: q.id, allow: setupOpts.answer!.allow, duration: setupOpts.answer!.duration as never });
				}
			}, 100)
		: undefined;
	try {
		for (const p of setupOpts.person ?? []) await world.person(p);
		const mcp = new McpAdapter({ socket: world.socket, autonomous: setupOpts.mode === "autonomous", client });
		const c = await mcp.connection(false);
		if (!c) throw new Error("the MCP shim could not reach the world's socket");
		const init = await c.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: client, version: "1" } });
		if (init.error || !init.result) throw new Error(`initialize failed: ${JSON.stringify(init.error ?? init)}`);
		c.send({ jsonrpc: "2.0", method: "notifications/initialized" });
		const list = await c.request("tools/list", {});
		const tools: McpTool[] = list.result?.tools ?? [];
		return {
			world,
			seeded: seeded!,
			server: {
				name: init.result.serverInfo?.name ?? "toolbelt",
				version: init.result.serverInfo?.version ?? "",
				protocolVersion: init.result.protocolVersion,
				instructions: init.result.instructions ?? "",
			},
			tools,
			async call(name, args) {
				const r = await c.request("tools/call", { name, arguments: args });
				if (r.closed) return { text: "ToolBelt is not reachable.", isError: true };
				if (r.error) return { text: `Error ${r.error.code}: ${r.error.message}`, isError: true };
				const text = (r.result.content ?? []).map((x: { type: string; text?: string }) => (x.type === "text" ? x.text : `[${x.type}]`)).join("\n");
				return { text, isError: r.result.isError === true };
			},
			person: (a) => world.person(a),
			navigated: world.navigated,
			// No file until the first call: a model that answers without tools leaves no audit log.
			audit: () => (existsSync(join(world.dir, "agent-audit.jsonl")) ? world.audit() : []),
			async stop() {
				clearInterval(answering);
				await mcp.close();
				await world.stop();
			},
		};
	} catch (e) {
		clearInterval(answering);
		await world.stop();
		throw e;
	}
}
