#!/usr/bin/env bun
// Prepares the git-ignored Electrobun devkit (.hutch/devkit) when a fresh checkout or worktree
// doesn't have it yet: vite.config.ts and the app's typecheck import it. `bun run preview` and
// `bun run views` run this first; `bun run dev`, `build` and `typecheck` run `electrobun prepare`.
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
if (!existsSync(join(root, ".hutch/devkit"))) {
	console.log("Preparing the Electrobun devkit (bun run devkit)…");
	let failure: string | null = null;
	try {
		const run = Bun.spawnSync([process.execPath, "run", "devkit"], { cwd: root, stdout: "inherit", stderr: "inherit" });
		if (run.exitCode !== 0) failure = `it exited with code ${run.exitCode ?? `signal ${run.signalCode}`} (its output is above)`;
		else if (!existsSync(join(root, ".hutch/devkit"))) failure = "it finished without creating .hutch/devkit";
	} catch (error) {
		failure = error instanceof Error ? error.message : String(error);
	}
	if (failure) {
		console.error(`Couldn't prepare the Electrobun devkit: \`bun run devkit\` failed: ${failure}.`);
		process.exit(1);
	}
}
