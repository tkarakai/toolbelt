// Which session a terminal command's connection continues (docs/agent-interface.md, Transport).
// The hello's `group` labels it: TOOLBELT_SESSION when set, else the nearest stable ancestor
// process, so a pipe (`toolbelt act … | head`), a `$(…)` or an agent's `bash -c` per command
// doesn't start another session.

/** One row of the process table. */
export type Proc = { pid: number; ppid: number; command: string };

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh"]);
/** The longest TOOLBELT_SESSION label used. */
export const SESSION_LABEL_MAX = 64;

function isShell(command: string) {
	const argv0 = command.trimStart().split(/\s+/, 1)[0] ?? "";
	// A login shell's argv0 starts with "-" (`-zsh`).
	return SHELLS.has(argv0.slice(argv0.lastIndexOf("/") + 1).replace(/^-/, ""));
}

/**
 * A shell that exists only for one command line or one part of it: `sh -c …` (agents run each
 * command this way), or a subshell or pipeline element forked from a shell, which shows its
 * parent's command line. An interactive shell or a script's shell is stable.
 */
function transient(proc: Proc, parent: Proc | undefined) {
	if (!isShell(proc.command)) return false;
	for (const arg of proc.command.trim().split(/\s+/).slice(1)) {
		if (arg === "--" || !arg.startsWith("-")) break;
		if (!arg.startsWith("--") && arg.slice(1).includes("c")) return true;
	}
	return parent !== undefined && parent.command === proc.command;
}

/** The first ancestor from `start` up that isn't a transient shell, or null when unsure. */
export function stableAncestor(table: Map<number, Proc>, start: number): number | null {
	let pid = start;
	for (let depth = 0; depth < 32; depth++) {
		const proc = table.get(pid);
		if (!proc) return null;
		if (!transient(proc, table.get(proc.ppid))) return pid;
		// A shell orphaned to launchd has no stable ancestor of its own.
		if (proc.ppid <= 1) return null;
		pid = proc.ppid;
	}
	return null;
}

/** The process table from `ps` (macOS and Linux), or null when it can't be read. */
export function processTable(): Map<number, Proc> | null {
	try {
		const ps = Bun.spawnSync(["ps", "-A", "-ww", "-o", "pid=,ppid=,command="], { stdout: "pipe", stderr: "ignore" });
		if (ps.exitCode !== 0) return null;
		const table = new Map<number, Proc>();
		for (const line of ps.stdout.toString().split("\n")) {
			const m = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line);
			if (m) table.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), command: m[3].trim() });
		}
		return table;
	} catch {
		return null;
	}
}

/** The hello's `group`: `session:<label>`, `pid:<stable ancestor>`, or `ppid:<parent>` as a fallback. */
export function sessionGroup(env: Record<string, string | undefined>, ppid: number, table: () => Map<number, Proc> | null = processTable): string {
	const label = env.TOOLBELT_SESSION?.trim().slice(0, SESSION_LABEL_MAX);
	if (label) return `session:${label}`;
	const procs = table();
	const pid = procs ? stableAncestor(procs, ppid) : null;
	return pid ? `pid:${pid}` : `ppid:${ppid}`;
}
