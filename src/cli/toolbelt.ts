#!/usr/bin/env bun
// `toolbelt`: ToolBelt's agent interface from a terminal (docs/agent-interface.md). `toolbelt mcp` is the
// stdio MCP server agents start; the other commands are for people, scripts and coding agents.
// Both talk to the running app over its agent socket; nothing here reads plugin data directly.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { MCP_CAPABILITIES, MCP_INSTRUCTIONS, MCP_RESOURCE_TEMPLATES, MCP_VERSIONS, MODERN_VERSIONS, mcpTools } from "../shared/agent-tools";
import { bundledSettingsFolder } from "../shared/variant";
import { sessionGroup } from "./session-group";
import skill from "./SKILL.md" with { type: "text" };

const HELP = `toolbelt — read ToolBelt's plugin screens, and act in the ones you allow, from the terminal or an AI agent.

Usage:
  toolbelt status                       App version, updates, plugins and their screens
  toolbelt map [plugin]                 What a plugin's screens let you do: filters, actions, dialogs
                                        and fields (without a plugin: the plugins and what each is for)
      --vocabulary   only the map's Vocabulary: the person's own words (labels and the like)
  toolbelt screens [plugin]             Screens agents can read, with their view controls
  toolbelt read <plugin> [screen]       A screen as text (the plugin's default screen if omitted)
      --max-rows N   rows per table (default 50)
      --table ID --offset N   page through one table (offsets count top-level rows)
      --parent ROW   with --table: page that row's child rows instead
      --details      include each row's inspector details (left out by default)
      --row ROW      read one row (its id, or words from its title): its details, notes, forms
                     and what each of its actions does
      --json         the plugin's UI tree as JSON
      View: your own copy of the screen, searched, filtered and sorted (never the person's):
      --search TEXT          the screen's search
      --filter ID=A,B        check these options of a filter (ID= for all); repeatable
      --sort TABLE=KEY       sort a table by a column (-KEY descending; TABLE= unsorted); repeatable
      --control ID=VALUE     set a page control; repeatable
      --person               read exactly what the person's screens show instead
      --acting               read your acting copy (where act and fill work), dialogs included
  toolbelt show <plugin> [screen]       Show the person a screen on every ToolBelt screen they
                                        have open, with the same view options (asks them first)
      --row ID               select this row (its {id: …} in read) with its details open
      --open-window          open ToolBelt's window on the Mac if it's closed
  toolbelt act <plugin> <screen> <action>   Run an action (its id or label) in your acting copy of
                                        the screen; changes ask the person in ToolBelt first
      --row ROW              the row it acts on (its id, or words from its title); repeat for
                             several rows
      --item ITEM            with --row: the item of one of the row's lists it acts on (its
                             id, or the person's words for it)
      --set FIELD=VALUE      for an action that opens a dialog: fill it and submit it; repeatable
                             (the same field again adds a value: --set Tag=a --set Tag=b)
      --submit               for an action that opens a dialog: submit it as it is (a dialog
                             that asks nothing, or nothing more than its --set values)
      --table ID             the table, when row ids repeat across tables
      --target ID            one of the action's targets
      --text TEXT            text for an action that takes it
      --dialog ID            the dialog the action is in
      --open-window          open ToolBelt's window to ask, if no ToolBelt screen is open
      View options (and --person) replace your acting copy's view first.
  toolbelt fill <plugin> <screen> [form]   Set fields of a form (its id or title; without it, the
                                        form that has those fields) in your acting copy
      --set FIELD=VALUE      a field (id or label) and its value; repeatable. FIELD= or
                             FIELD=null clears it; a tag goes by its name (--set Priority=High)
      --old FIELD=VALUE      what a field or tag held when you read it (FIELD= for none);
                             repeatable like --set. A row's tags need it; if one changed since,
                             nothing is set
      --row ROW              the row whose fields these are (its id, or words from its title)
      --open-window          as for act; view options and --person as for act
  toolbelt batch <plugin> --steps JSON   Several changes with one approval: the person allows or
                                        denies them together, then they run in order. JSON is a
                                        list of steps, each act's arguments ({"action": "Settle",
                                        "row": "#12"}, with "values", "text", …) or, without
                                        "action", fill's ({"row": "#12", "values": {…},
                                        "old_values": {…}}); - reads the list from stdin
      --open-window          as for act
  toolbelt search <words…> [--plugin ID]  Lines mentioning every word, across all screens
  toolbelt plugins                      Installed plugins and available updates
  toolbelt history <plugin>             What changed in a plugin's data, newest first: who, what,
                                        and each row's and field's value before and after
      --row ID               only changes to this row (its {id: …} in read)
      --since WHEN           from a time on: 2026-11-30, 2026-11-30T09:00, or back from now: 90m, 24h, 7d, 2w
      --by WHO               me (this command's agent), person, agents or anyone (default)
      --limit N              changes to show (default 20, at most 100)
  toolbelt mcp                          Run as an MCP server on stdio (for Claude Code, Codex, …).
                                        It stays up while ToolBelt is quit or restarting and
                                        connects when ToolBelt is reachable
  toolbelt skill                        Print the agent skill file (SKILL.md)

Options:
  --socket PATH    ToolBelt's agent socket (default: agent.sock in the folder of the app this
                   command ships in, so ToolBelt Dev's command talks to ToolBelt Dev)
  --autonomous     Mark this session as autonomous: nobody is watching it
  --client NAME    Name the session in approvals, grants and the audit log (default toolbelt-cli,
                   or for mcp the MCP client's own name). Grants for a while bind to this name
  --json           Print the structured result as JSON (every command but mcp and skill)

Environment:
  TOOLBELT_SESSION   A label (up to 64 characters) that makes every command run with it one
                     session, from any shell. Agents running many commands: export it once,
                     set to something unique (TOOLBELT_SESSION=claude-$RANDOM). Commands that
                     run at the same time are separate sessions: run acting commands one by one.
  TOOLBELT_CLIENT    The default for --client.

ToolBelt must be running with Settings → Agent Access → "Let agents use ToolBelt" on.
One shell's or script's commands are one session, pipes and $(…) included: act and fill share
an acting copy, and its drafts, for 10 minutes after the last command.
Exit codes: 1 when ToolBelt can't be reached, 2 when the call was refused, denied or failed or
the command line is wrong.`;

/** A mistake in the command line: printed with a pointer to help, exit code 2. */
class UsageError extends Error {}
/** Flags each command takes, besides the global ones. */
const GLOBAL_FLAGS = ["socket", "autonomous", "json", "client", "help", "h"];
const VIEW_FLAGS = ["search", "filter", "sort", "control"];
const COMMAND_FLAGS: Record<string, string[]> = {
	status: [],
	map: ["plugin", "vocabulary"],
	screens: ["plugin"],
	read: ["max-rows", "table", "offset", "parent", "details", "no-details", "row", "person", "acting", ...VIEW_FLAGS],
	show: ["row", "open-window", ...VIEW_FLAGS],
	act: ["row", "item", "set", "submit", "table", "target", "text", "dialog", "open-window", "person", ...VIEW_FLAGS],
	fill: ["set", "old", "row", "open-window", "person", ...VIEW_FLAGS],
	batch: ["steps", "open-window"],
	search: ["plugin"],
	plugins: [],
	history: ["row", "since", "by", "limit"],
	mcp: [],
	skill: [],
	help: [],
};

type Args = { positional: string[]; flags: Map<string, string | true>; repeated: Map<string, string[]> };
const VALUED = ["socket", "client", "max-rows", "table", "offset", "parent", "row", "item", "plugin", "target", "text", "dialog", "set", "old", "since", "by", "limit", "steps", ...VIEW_FLAGS];
/** Flags that may be given more than once (`--filter a=x --filter b=y`). */
const REPEATABLE = new Set(["filter", "sort", "control", "row", "set", "old"]);
/** Every option some command takes: a valued option followed by one of these was given no value. */
const KNOWN = new Set([...GLOBAL_FLAGS, ...Object.values(COMMAND_FLAGS).flat()]);
function parse(argv: string[]): Args {
	const positional: string[] = [];
	const flags = new Map<string, string | true>();
	const repeated = new Map<string, string[]>();
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a.startsWith("--")) {
			const at = a.indexOf("=");
			const name = at < 0 ? a.slice(2) : a.slice(2, at);
			// `--row --json` gives --row no value; a value that starts with -- goes as --text=--value.
			const next = argv[i + 1];
			const nextIsOption = next?.startsWith("--") && KNOWN.has(next.slice(2).split("=")[0]);
			let value: string | true = at < 0 ? (VALUED.includes(name) && next !== undefined && !nextIsOption ? argv[++i] : true) : a.slice(at + 1);
			// A switch given a value: --details=false turns it off, --details=true on.
			if (at >= 0 && !VALUED.includes(name)) {
				const word = a.slice(at + 1).toLowerCase();
				if (["false", "no", "0", "off"].includes(word)) continue;
				if (!["true", "yes", "1", "on"].includes(word)) throw new UsageError(`--${name} is a switch: give it alone, or as --${name}=true or --${name}=false. Run toolbelt help.`);
				value = true;
			}
			flags.set(name, value);
			if (REPEATABLE.has(name) && typeof value === "string") repeated.set(name, [...(repeated.get(name) ?? []), value]);
		} else positional.push(a);
	}
	return { positional, flags, repeated };
}

/** read_screen/show_screen's `view` from the view flags, or undefined without any. */
/** `--set FIELD=VALUE` (or `--old`) pairs as a form's values; undefined without any. */
function setValues(sets: string[], flag = "set"): Record<string, string | string[]> | undefined {
	if (!sets.length) return undefined;
	const values: Record<string, string | string[]> = {};
	for (const pair of sets) {
		const at = pair.indexOf("=");
		if (at <= 0) throw new UsageError(`--${flag} needs FIELD=VALUE (got ${pair}). Run toolbelt help.`);
		const [field, value] = [pair.slice(0, at), pair.slice(at + 1)];
		// The same field given again gathers its values (several values of a tag, or of an options field).
		const had = values[field];
		values[field] = had === undefined ? value : Array.isArray(had) ? [...had, value] : [had, value];
	}
	return values;
}

function viewOf(flags: Args["flags"], repeated: Args["repeated"]) {
	const pairs = (name: string) =>
		(repeated.get(name) ?? []).map((p) => {
			const at = p.indexOf("=");
			if (at <= 0) throw new UsageError(`--${name} needs ID=VALUE (got ${p}). Run toolbelt help.`);
			return [p.slice(0, at), p.slice(at + 1)] as const;
		});
	const view: Record<string, unknown> = {};
	if (typeof flags.get("search") === "string") view.search = flags.get("search");
	const filters = pairs("filter");
	if (filters.length) view.filters = Object.fromEntries(filters.map(([id, v]) => [id, v ? v.split(",") : []]));
	const sort = pairs("sort");
	// `--sort TABLE=` returns the table to unsorted (`sort: { table: null }`).
	if (sort.length) view.sort = Object.fromEntries(sort.map(([table, key]) => [table, key || null]));
	const controls = pairs("control");
	if (controls.length) view.controls = Object.fromEntries(controls);
	return Object.keys(view).length ? view : undefined;
}

function socketPath(flags: Args["flags"]) {
	const flag = flags.get("socket");
	if (typeof flag === "string") return flag;
	if (process.env.TOOLBELT_AGENT_SOCKET) return process.env.TOOLBELT_AGENT_SOCKET;
	if (process.env.TOOLBELT_CONFIG_DIR) return join(process.env.TOOLBELT_CONFIG_DIR, "agent.sock");
	const folder = bundledSettingsFolder(import.meta.dir, (path) => readFileSync(path, "utf8")) ?? "Toolbelt";
	return join(homedir(), "Library/Application Support", folder, "agent.sock");
}

/**
 * The name this command's session goes by in ToolBelt's approvals, grants and audit log:
 * --client, else TOOLBELT_CLIENT; undefined for the default ("toolbelt-cli", or for `mcp` the MCP
 * client's own name). Grants for a while bind to it, so naming each agent keeps its grants its own.
 */
function clientName(flags: Args["flags"]) {
	const flag = flags.get("client");
	const name = (typeof flag === "string" ? flag : process.env.TOOLBELT_CLIENT ?? "").trim().slice(0, 64);
	return name || undefined;
}

const UNREACHABLE = (path: string) =>
	`ToolBelt isn't reachable at ${path}.\nIs ToolBelt running, with Settings → Agent Access → "Let agents use ToolBelt" on?`;

/** A line-based connection to the agent socket. */
async function connect(path: string, onLine: (line: string) => void, onClose: () => void) {
	const decoder = new TextDecoder();
	let buffer = "";
	return Bun.connect({
		unix: path,
		socket: {
			data(_socket, chunk) {
				buffer += decoder.decode(chunk, { stream: true });
				let i: number;
				while ((i = buffer.indexOf("\n")) >= 0) {
					const line = buffer.slice(0, i);
					buffer = buffer.slice(i + 1);
					if (line.trim()) onLine(line);
				}
			},
			close: onClose,
			error: onClose,
		},
	});
}

const RESTARTING = (path: string) =>
	`ToolBelt isn't reachable right now: it's restarting or quit, or agents were turned off in Settings → Agent Access. Try again in a few seconds; if it persists, ask the person to open ToolBelt and turn agents on. (Agent socket: ${path})`;

/** The version of the app this command ships in, for the shim's own answers; "unknown" outside a bundle. */
function bundledVersion() {
	try {
		const info = JSON.parse(readFileSync(join(import.meta.dir, "../../version.json"), "utf8")) as { version?: unknown };
		return typeof info.version === "string" ? info.version : "unknown";
	} catch {
		return "unknown";
	}
}

/**
 * What the shim answers itself while ToolBelt can't be reached: the handshake and the lists that
 * don't depend on ToolBelt's state (the tools and the screen template are fixed for this build;
 * no screen can be read, so there are no resources). Undefined for anything that needs ToolBelt.
 */
function offlineAnswer(method: string, params: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
	switch (method) {
		case "initialize": {
			const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : "";
			return {
				protocolVersion: MCP_VERSIONS.includes(requested) ? requested : MCP_VERSIONS[0],
				capabilities: MCP_CAPABILITIES,
				serverInfo: { name: "toolbelt", title: "ToolBelt", version: bundledVersion() },
				instructions: MCP_INSTRUCTIONS,
			};
		}
		case "server/discover":
			return { supportedVersions: [...MODERN_VERSIONS, ...MCP_VERSIONS], capabilities: MCP_CAPABILITIES, instructions: MCP_INSTRUCTIONS };
		case "tools/list":
			return { tools: mcpTools() };
		case "prompts/list":
			return { prompts: [] };
		case "resources/list":
			return { resources: [] };
		case "resources/templates/list":
			return { resourceTemplates: MCP_RESOURCE_TEMPLATES };
	}
	return undefined;
}

/**
 * `toolbelt mcp`: pipe stdio to the socket, after a hello line. When ToolBelt goes away (an
 * update, a restart, agents turned off), the shim stays up for its MCP client: it answers
 * requests with a "not reachable" error, reconnects with backoff (and right away when a request
 * arrives), replays the client's `initialize`, `initialized` and resource subscriptions on the
 * new session, and tells the client the resource list may have changed. A modern client (MCP
 * 2026-07-28) has no handshake to replay: its open `subscriptions/listen` streams are sent again
 * with their ids, their acknowledgments swallowed, and the streams told the list and their screens
 * may have changed. The streams outlive ToolBelt for the client: their graceful end when ToolBelt
 * stops isn't passed on.
 */
async function mcp(path: string, autonomous: boolean, name?: string) {
	const hello = JSON.stringify({ toolbelt: 1, client: "mcp", ...(name ? { name } : {}), mode: autonomous ? "autonomous" : "interactive" }) + "\n";
	type Conn = Awaited<ReturnType<typeof connect>>;
	let socket: Conn | null = null;
	// Read through a function: callbacks change `socket`, which narrowing can't see.
	const current = (): Conn | null => socket;
	let ended = false;
	let initialize: Record<string, unknown> | null = null;
	let initialized = false;
	const subscriptions = new Set<string>();
	/** The client's open modern streams: request id (as JSON) → the request line. */
	const listens = new Map<string, string>();
	/** Replayed streams whose acknowledgment the client already had. */
	const replayed = new Set<string>();
	// Replies to the shim's own replayed requests aren't the client's.
	const own = new Set<string>();
	let seq = 0;
	const out = (message: unknown) => process.stdout.write(JSON.stringify(message) + "\n");
	const fromServer = (line: string) => {
		if (own.size || listens.size)
			try {
				const m = JSON.parse(line);
				if (typeof m.id === "string" && own.delete(m.id)) return;
				// A stream's end (ToolBelt stopping) stays with the shim, which reopens it.
				if (m.id !== undefined && m.method === undefined && listens.has(JSON.stringify(m.id))) return;
				const sub = m.method === "notifications/subscriptions/acknowledged" ? m.params?._meta?.["io.modelcontextprotocol/subscriptionId"] : undefined;
				if (sub !== undefined && replayed.delete(JSON.stringify(sub))) return;
			} catch {}
		process.stdout.write(line + "\n");
	};

	async function open(): Promise<boolean> {
		let conn: Conn;
		try {
			let closed = false;
			conn = await connect(path, fromServer, () => {
				if (closed) return;
				closed = true;
				if (socket === conn) socket = null;
				if (!ended) void retry();
			});
		} catch {
			return false;
		}
		conn.write(hello);
		socket = conn;
		return true;
	}

	/**
	 * Connects again and restores the client's session on the new connection. The retry loop and a
	 * client's request may both ask at once: they share one attempt, so only one connection opens.
	 */
	let reopening: Promise<boolean> | null = null;
	function reopen(): Promise<boolean> {
		return (reopening ??= restore().finally(() => (reopening = null)));
	}
	async function restore(): Promise<boolean> {
		if (socket) return true;
		if (!(await open())) return false;
		const request = (method: string, params: unknown) => {
			const id = `toolbelt-shim-${++seq}`;
			own.add(id);
			socket!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
		};
		if (initialize) request("initialize", initialize.params ?? {});
		if (initialized) socket!.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
		for (const uri of subscriptions) request("resources/subscribe", { uri });
		if (initialized) out({ jsonrpc: "2.0", method: "notifications/resources/list_changed" });
		for (const [key, line] of listens) {
			replayed.add(key);
			socket!.write(line + "\n");
			const { id, params } = JSON.parse(line);
			const tag = { _meta: { "io.modelcontextprotocol/subscriptionId": id } };
			if (params?.notifications?.resourcesListChanged === true) out({ jsonrpc: "2.0", method: "notifications/resources/list_changed", params: tag });
			for (const uri of Array.isArray(params?.notifications?.resourceSubscriptions) ? params.notifications.resourceSubscriptions : [])
				out({ jsonrpc: "2.0", method: "notifications/resources/updated", params: { uri, ...tag } });
		}
		return true;
	}

	let retrying = false;
	async function retry() {
		if (retrying) return;
		retrying = true;
		for (let delay = 250; !socket && !ended; delay = Math.min(delay * 2, 5000)) {
			await Bun.sleep(delay);
			if (!socket && !ended) await reopen();
		}
		retrying = false;
	}

	// ToolBelt not running yet (or agents off): stay up for the client, answer its handshake and
	// tools/list ourselves, and connect when ToolBelt comes up, so the client doesn't mark the
	// server failed for the rest of its session.
	if (!(await open())) {
		console.error(`${UNREACHABLE(path)}\nServing ToolBelt's tools anyway; they connect once ToolBelt is reachable.`);
		void retry();
	}
	const decoder = new TextDecoder();
	let buffer = "";
	for await (const chunk of process.stdin as unknown as AsyncIterable<Uint8Array>) {
		buffer += decoder.decode(chunk, { stream: true });
		let i: number;
		while ((i = buffer.indexOf("\n")) >= 0) {
			const line = buffer.slice(0, i);
			buffer = buffer.slice(i + 1);
			if (!line.trim()) continue;
			let message: { id?: unknown; method?: unknown; params?: { uri?: unknown; requestId?: unknown } } | null = null;
			try {
				message = JSON.parse(line);
			} catch {}
			// What a new connection needs to continue this client's session.
			if (message?.method === "initialize") initialize = message as Record<string, unknown>;
			if (message?.method === "notifications/initialized") initialized = true;
			if (message?.method === "resources/subscribe" && typeof message.params?.uri === "string") subscriptions.add(message.params.uri);
			if (message?.method === "resources/unsubscribe" && typeof message.params?.uri === "string") subscriptions.delete(message.params.uri);
			if (message?.method === "subscriptions/listen" && message.id !== undefined && message.id !== null) listens.set(JSON.stringify(message.id), line);
			if (message?.method === "notifications/cancelled" && message.params?.requestId !== undefined) listens.delete(JSON.stringify(message.params.requestId));
			const isRequest = message?.id !== undefined && message?.id !== null;
			// A reconnection replays initialize itself, so an initialize that finds ToolBelt away is answered here.
			if (!current() && isRequest && message?.method !== "initialize") await reopen();
			const conn = current();
			if (conn) conn.write(line + "\n");
			else if (isRequest) {
				const method = typeof message?.method === "string" ? message.method : "";
				const params = message?.params as Record<string, unknown> | undefined;
				const answer = offlineAnswer(method, params);
				const meta = params?._meta as Record<string, unknown> | undefined;
				// A modern request (MCP 2026-07-28) gets a modern result.
				const modern = !!meta && "io.modelcontextprotocol/protocolVersion" in meta;
				if (answer)
					out({ jsonrpc: "2.0", id: message!.id, result: modern ? { ...answer, resultType: "complete", _meta: { "io.modelcontextprotocol/serverInfo": { name: "toolbelt", title: "ToolBelt", version: bundledVersion() } } } : answer });
				else out({ jsonrpc: "2.0", id: message!.id, error: { code: -32000, message: RESTARTING(path), data: { reason: "unreachable" } } });
			}
		}
	}
	ended = true;
	current()?.end();
}

/** One tool call over MCP, for the terminal commands. */
async function call(path: string, autonomous: boolean, tool: string, args: Record<string, unknown>, name?: string) {
	const PROGRESS = "toolbelt-cli";
	let waiting = false;
	const pending = new Map<number, (message: any) => void>();
	let socket: Awaited<ReturnType<typeof connect>>;
	try {
		socket = await connect(
			path,
			(line) => {
				const message = JSON.parse(line);
				if (typeof message.id === "number") pending.get(message.id)?.(message);
				// The call waits for the person: say so once, on stderr, so the wait isn't silent.
				else if (message.method === "notifications/progress" && message.params?.progressToken === PROGRESS && !waiting) {
					waiting = true;
					const total = Number(message.params.total);
					console.error(`Waiting for the person to answer in ToolBelt${Number.isFinite(total) && total > 0 ? ` (up to ${Math.round(total)} s)` : ""}…`);
				}
			},
			() => {
				for (const resolve of pending.values()) resolve({ error: { message: "ToolBelt closed the connection" } });
			},
		);
	} catch {
		console.error(UNREACHABLE(path));
		process.exit(1);
	}
	let next = 1;
	const request = (method: string, params: unknown) =>
		new Promise<any>((resolve) => {
			const id = next++;
			pending.set(id, resolve);
			socket.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
		});
	// One shell's, script's or agent's calls group into one session: its acting copy, drafts and
	// "this session" grants carry over (TOOLBELT_SESSION, else the nearest stable ancestor process).
	socket.write(JSON.stringify({ toolbelt: 1, client: "toolbelt-cli", ...(name ? { name } : {}), mode: autonomous ? "autonomous" : "interactive", group: sessionGroup(process.env, process.ppid) }) + "\n");
	// A modern (MCP 2026-07-28) request needs no handshake: it names its version itself.
	const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "toolbelt-cli", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {}, progressToken: PROGRESS };
	const response = await request("tools/call", { name: tool, arguments: args, _meta: meta });
	socket.end();
	if (response.error) throw new Error(response.error.message);
	return response.result as { content: { type: string; text: string }[]; structuredContent?: unknown; isError?: boolean };
}

async function main() {
	const { positional, flags, repeated } = parse(process.argv.slice(2));
	const [command, ...rest] = positional;
	if (command && COMMAND_FLAGS[command]) {
		const unknown = [...flags.keys()].filter((f) => !GLOBAL_FLAGS.includes(f) && !COMMAND_FLAGS[command].includes(f));
		if (unknown.length) throw new UsageError(`Unknown option${unknown.length === 1 ? "" : "s"} for toolbelt ${command}: ${unknown.map((f) => `--${f}`).join(", ")}. Run toolbelt help.`);
		for (const name of VALUED)
			if (flags.get(name) === true) throw new UsageError(`--${name} needs a value. Run toolbelt help.`);
	}
	if (!command || command === "help" || flags.has("help") || flags.has("h")) {
		console.log(HELP);
		return;
	}
	if (command === "skill") {
		process.stdout.write(skill);
		return;
	}
	const path = socketPath(flags);
	const autonomous = flags.has("autonomous");
	if (command === "mcp") return mcp(path, autonomous, clientName(flags));
	const int = (name: string) => {
		const v = flags.get(name);
		if (typeof v !== "string") return undefined;
		const n = Number(v);
		if (!Number.isInteger(n) || n < 0) throw new UsageError(`--${name} needs a whole number`);
		return n;
	};
	const plugin = typeof flags.get("plugin") === "string" ? (flags.get("plugin") as string) : undefined;
	let tool: string;
	let args: Record<string, unknown> = {};
	switch (command) {
		case "status":
			tool = "toolbelt_status";
			break;
		case "map":
			tool = "read_map";
			if (rest[0] ?? plugin) args = { plugin: rest[0] ?? plugin };
			if (flags.get("vocabulary")) {
				if (args.plugin === undefined) throw new UsageError("Usage: toolbelt map <plugin> --vocabulary");
				args.part = "vocabulary";
			}
			break;
		case "screens":
			tool = "list_screens";
			if (rest[0] ?? plugin) args = { plugin: rest[0] ?? plugin };
			break;
		case "read":
			if (!rest[0]) throw new UsageError("Usage: toolbelt read <plugin> [screen]");
			tool = "read_screen";
			args = {
				plugin: rest[0],
				...(rest[1] ? { screen: rest[1] } : {}),
				...(int("max-rows") !== undefined ? { max_rows: int("max-rows") } : {}),
				...(typeof flags.get("table") === "string" ? { table: flags.get("table") } : {}),
				...(typeof flags.get("parent") === "string" ? { parent: flags.get("parent") } : {}),
				...(int("offset") !== undefined ? { offset: int("offset") } : {}),
				...(flags.has("details") ? { details: true } : flags.has("no-details") ? { details: false } : {}),
				...(typeof flags.get("row") === "string" ? { row: flags.get("row") } : {}),
			};
			{
				const view = viewOf(flags, repeated);
				if (view && flags.has("person")) throw new UsageError("--person reads the person's view; it can't be combined with view options.");
				if (flags.has("acting") && (view || flags.has("person"))) throw new UsageError("--acting reads your acting copy with the view it has; give view options to act or fill instead.");
				if (flags.has("person")) args.view = "person";
				else if (view) args.view = view;
				if (flags.has("acting")) args.acting = true;
			}
			break;
		case "show": {
			if (!rest[0]) throw new UsageError("Usage: toolbelt show <plugin> [screen]");
			tool = "show_screen";
			const view = viewOf(flags, repeated);
			args = { plugin: rest[0], ...(rest[1] ? { screen: rest[1] } : {}), ...(view ? { view } : {}), ...(typeof flags.get("row") === "string" ? { row: flags.get("row") } : {}), ...(flags.has("open-window") ? { open_window: true } : {}) };
			break;
		}
		case "act": {
			if (rest.length < 3) throw new UsageError("Usage: toolbelt act <plugin> <screen> <action> [--row ID]…");
			tool = "run_action";
			const rows = repeated.get("row") ?? [];
			const filled = setValues(repeated.get("set") ?? []);
			args = {
				plugin: rest[0],
				screen: rest[1],
				action: rest.slice(2).join(" "),
				...(filled ? { values: filled } : flags.has("submit") ? { values: {} } : {}),
				...(rows.length === 1 ? { row: rows[0] } : rows.length > 1 ? { rows } : {}),
				...(typeof flags.get("item") === "string" ? { item: flags.get("item") } : {}),
				...(typeof flags.get("table") === "string" ? { table: flags.get("table") } : {}),
				...(typeof flags.get("target") === "string" ? { target: flags.get("target") } : {}),
				...(typeof flags.get("text") === "string" ? { text: flags.get("text") } : {}),
				...(typeof flags.get("dialog") === "string" ? { dialog: flags.get("dialog") } : {}),
				...(flags.has("open-window") ? { open_window: true } : {}),
			};
			actingView(args);
			break;
		}
		case "fill": {
			if (rest.length < 2) throw new UsageError("Usage: toolbelt fill <plugin> <screen> [form] --set FIELD=VALUE…");
			tool = "fill_form";
			const values = setValues(repeated.get("set") ?? []);
			if (!values) throw new UsageError("toolbelt fill needs at least one --set FIELD=VALUE. Run toolbelt help.");
			const old = setValues(repeated.get("old") ?? [], "old");
			args = { plugin: rest[0], screen: rest[1], ...(rest.length > 2 ? { form: rest.slice(2).join(" ") } : {}), values, ...(old ? { old_values: old } : {}), ...(typeof flags.get("row") === "string" ? { row: flags.get("row") } : {}), ...(flags.has("open-window") ? { open_window: true } : {}) };
			if ((repeated.get("row") ?? []).length > 1) throw new UsageError("toolbelt fill takes one --row.");
			actingView(args);
			break;
		}
		case "batch": {
			const usage = "Usage: toolbelt batch <plugin> --steps JSON (or --steps - to read it from stdin)";
			if (rest.length !== 1) throw new UsageError(usage);
			const given = flags.get("steps");
			if (typeof given !== "string") throw new UsageError(usage);
			let steps: unknown;
			try {
				steps = JSON.parse(given === "-" ? await Bun.stdin.text() : given);
			} catch {
				throw new UsageError("--steps needs a JSON list of steps. Run toolbelt help.");
			}
			if (!Array.isArray(steps)) throw new UsageError("--steps needs a JSON list of steps. Run toolbelt help.");
			tool = "run_batch";
			args = { plugin: rest[0], steps, ...(flags.has("open-window") ? { open_window: true } : {}) };
			break;
		}
		case "search":
			if (!rest.length) throw new UsageError("Usage: toolbelt search <words…>");
			tool = "search_screens";
			args = { query: rest.join(" "), ...(plugin ? { plugin } : {}) };
			break;
		case "plugins":
			tool = "list_plugins";
			break;
		case "history": {
			if (!rest[0]) throw new UsageError("Usage: toolbelt history <plugin> [--row ID] [--since WHEN] [--by me|person|agents|anyone] [--limit N]");
			tool = "read_history";
			if ((repeated.get("row") ?? []).length > 1) throw new UsageError("toolbelt history takes one --row.");
			const by = flags.get("by");
			if (typeof by === "string" && !["me", "person", "agents", "anyone"].includes(by)) throw new UsageError("--by needs me, person, agents or anyone. Run toolbelt help.");
			const limit = int("limit");
			if (limit !== undefined && (limit < 1 || limit > 100)) throw new UsageError("--limit needs a whole number from 1 to 100");
			args = {
				plugin: rest[0],
				...(typeof flags.get("row") === "string" ? { row: flags.get("row") } : {}),
				...(typeof flags.get("since") === "string" ? { since: flags.get("since") } : {}),
				...(typeof by === "string" ? { by } : {}),
				...(limit !== undefined ? { limit } : {}),
			};
			break;
		}
		default:
			throw new UsageError(`Unknown command ${command}. Run toolbelt help.`);
	}
	/** act and fill: the view flags (or --person) replace the acting copy's view. */
	function actingView(target: Record<string, unknown>) {
		const view = viewOf(flags, repeated);
		if (view && flags.has("person")) throw new UsageError("--person copies the person's view; it can't be combined with view options.");
		if (flags.has("person")) target.view = "person";
		else if (view) target.view = view;
	}
	// --json asks every tool for its structured result.
	if (flags.has("json")) args.format = "json";
	const result = await call(path, autonomous, tool, args, clientName(flags));
	if (flags.has("json") && result.structuredContent !== undefined && !result.isError)
		console.log(JSON.stringify(result.structuredContent, null, 2));
	else console.log(result.content.map((c) => c.text).join("\n"));
	if (result.isError) process.exit(2);
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(error instanceof UsageError ? 2 : 1);
});
