// Which session the `toolbelt` command's calls continue (docs/agent-interface.md, Transport): one
// shell's or script's calls, pipes and subshells included, share a session and its acting copy;
// TOOLBELT_SESSION joins shells; unrelated shells stay apart.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionGroup, stableAncestor, type Proc } from "../src/cli/session-group";
import { createWorld, type World } from "./agent-scenarios/harness";
import { CLI } from "./agent-scenarios/adapters";

const table = (...rows: [number, number, string][]) => new Map<number, Proc>(rows.map(([pid, ppid, command]) => [pid, { pid, ppid, command }]));

describe("the CLI's session group", () => {
	test("skips shells that exist for one command line, up to a stable ancestor", () => {
		// An agent runs each command in its own `zsh -c`; a pipe or $(…) forks a subshell.
		const agent = table(
			[100, 1, "/usr/local/bin/claude --verbose"],
			[200, 100, "/bin/zsh -c -l source snapshot && eval 'toolbelt act x | head'"],
			[201, 200, "/bin/zsh -c -l source snapshot && eval 'toolbelt act x | head'"],
			[300, 100, "bash -lc toolbelt fill x"],
		);
		expect(stableAncestor(agent, 201)).toBe(100);
		expect(stableAncestor(agent, 300)).toBe(100);
		// An interactive shell and a script's shell are stable, as are their subshells' parents.
		const terminal = table(
			[10, 1, "login -pf me"],
			[11, 10, "-zsh"],
			[12, 11, "-zsh"],
			[13, 11, "bash ./deploy.sh"],
			[14, 13, "bash ./deploy.sh"],
			[15, 11, "/bin/zsh -il"],
		);
		expect(stableAncestor(terminal, 11)).toBe(11);
		expect(stableAncestor(terminal, 12)).toBe(11);
		expect(stableAncestor(terminal, 14)).toBe(13);
		expect(stableAncestor(terminal, 15)).toBe(15);
		// Unsure (an orphaned one-shot shell, a missing process): the caller falls back to ppid.
		expect(stableAncestor(table([5, 1, "sh -c toolbelt status"]), 5)).toBeNull();
		expect(stableAncestor(terminal, 999)).toBeNull();
	});

	test("TOOLBELT_SESSION names the group, trimmed and bounded; without a process table it's the parent", () => {
		expect(sessionGroup({ TOOLBELT_SESSION: "  run-7  " }, 42, () => null)).toBe("session:run-7");
		expect(sessionGroup({ TOOLBELT_SESSION: "x".repeat(100) }, 42, () => null)).toBe(`session:${"x".repeat(64)}`);
		expect(sessionGroup({ TOOLBELT_SESSION: "   " }, 42, () => null)).toBe("ppid:42");
		expect(sessionGroup({}, 201, () => table([100, 1, "claude"], [201, 100, "sh -c x"]))).toBe("pid:100");
	});
});

describe("CLI sessions through real shells", () => {
	let world: World;
	let dir: string;
	beforeAll(async () => {
		world = await createWorld({ acting: true });
		dir = mkdtempSync(join(tmpdir(), "tb-cli-sessions-"));
		// How people run it: a command on PATH that execs Bun, so the shell is its parent.
		writeFileSync(join(dir, "toolbelt"), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
		chmodSync(join(dir, "toolbelt"), 0o755);
	});
	afterAll(async () => {
		await world.stop();
		rmSync(dir, { recursive: true, force: true });
	});

	/** Runs a script with its own `bash`, as a person's script or terminal would. */
	async function script(name: string, body: string, env: Record<string, string> = {}) {
		const file = join(dir, `${name}.sh`);
		writeFileSync(file, `set -e\n${body}\n`);
		const base: Record<string, string | undefined> = { ...process.env, PATH: `${dir}:${process.env.PATH}`, TOOLBELT_AGENT_SOCKET: world.socket };
		delete base.TOOLBELT_SESSION;
		const p = Bun.spawn(["bash", file], { env: { ...base, ...env }, stdout: "pipe", stderr: "pipe" });
		const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
		if (code !== 0) throw new Error(`${name} exited ${code}: ${err}${out}`);
		return out;
	}
	/** The audit log so far (none before the first call). */
	const audit = () => {
		try {
			return world.audit();
		} catch {
			return [];
		}
	};
	const sessions = async (from: number) => {
		await Bun.sleep(80);
		return new Set(audit().slice(from).filter((e) => e.client === "toolbelt-cli").map((e) => e.session));
	};

	test("a pipe, a $(…) and a bash -c in one script share its session and acting draft", { timeout: 30_000 }, async () => {
		const from = audit().length;
		const out = await script(
			"pipeline",
			[
				// Each line forks a shell between the script and the command (`; true` stops Bash
				// from exec'ing the command in place), as an agent's `eval` wrapper does.
				`{ toolbelt act errands list "New errand"; true; } | cat`,
				`filled=$(toolbelt fill errands list "New errand" --set Title="Buy milk"; true)`,
				`echo "$filled" | grep -q "the form is a draft"`,
				`bash -c 'toolbelt read errands list --acting; true' | cat`,
			].join("\n"),
		);
		expect(out).toContain("Dialog \"New errand\" opened.");
		expect(out).toContain("## Dialog open: New errand");
		expect(out).toContain("- Title [title] (text): Buy milk");
		expect((await sessions(from)).size).toBe(1);
	});

	test("TOOLBELT_SESSION joins shells; unrelated shells keep their own drafts", { timeout: 30_000 }, async () => {
		const label = { TOOLBELT_SESSION: `test-${crypto.randomUUID()}` };
		let from = audit().length;
		await script("labelled-a", `toolbelt act errands list "New errand"\ntoolbelt fill errands list "New errand" --set Title="Pick up parcel"`, label);
		const joined = await script("labelled-b", `toolbelt read errands list --acting`, label);
		expect(joined).toContain("- Title [title] (text): Pick up parcel");
		expect((await sessions(from)).size).toBe(1);

		from = audit().length;
		await script("alone-a", `toolbelt act errands list "New errand"\ntoolbelt fill errands list "New errand" --set Title="Return library books"`);
		const other = await script("alone-b", `toolbelt read errands list --acting`);
		expect(other).not.toContain("Dialog open");
		expect(other).not.toContain("Return library books");
		expect((await sessions(from)).size).toBe(2);
	});
});
