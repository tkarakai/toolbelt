import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/release/core";
import { stageMain } from "../src/release/cli";

const roots: string[] = [];
afterEach(() => {
  for (const p of roots.splice(0)) rmSync(p, { recursive: true, force: true });
});
const git = (cwd: string, ...args: string[]) =>
  run(["git", "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], cwd);

/** A bare origin with two commits on main, and a clone left behind on a feature branch with edits. */
async function repos() {
  const root = mkdtempSync(join(tmpdir(), "tb-release-prepare-"));
  roots.push(root);
  const origin = join(root, "origin.git"),
    seed = join(root, "seed"),
    mine = join(root, "mine");
  await run(["git", "init", "--quiet", "--bare", "--initial-branch=main", origin]);
  await run(["git", "clone", "--quiet", origin, seed]);
  writeFileSync(join(seed, "CHANGELOG.md"), "# Changelog\n\n## Unreleased\n- One\n");
  await git(seed, "add", ".");
  await git(seed, "commit", "--quiet", "-m", "one");
  await git(seed, "push", "--quiet", "origin", "HEAD:main");
  await run(["git", "clone", "--quiet", origin, mine]);
  await git(mine, "switch", "--quiet", "-c", "feature");
  writeFileSync(join(mine, "CHANGELOG.md"), "# Changelog\n\n## Unreleased\n- Unmerged work\n");
  // main moves on after this clone was made: its own main is stale.
  writeFileSync(join(seed, "CHANGELOG.md"), "# Changelog\n\n## Unreleased\n- One\n- Two\n");
  await git(seed, "commit", "--quiet", "-am", "two");
  await git(seed, "push", "--quiet", "origin", "HEAD:main");
  return { origin, seed, mine, tip: await git(seed, "rev-parse", "HEAD") };
}

test("preparation stages a fresh origin/main, whatever the invoking checkout holds, and leaves that checkout alone", async () => {
  const { mine, tip } = await repos();
  const stage = await stageMain(mine);
  expect(stage.base).toBe(tip);
  expect(await git(stage.dir, "rev-parse", "HEAD")).toBe(tip);
  // The merged notes, not the feature branch's edits.
  expect(readFileSync(join(stage.dir, "CHANGELOG.md"), "utf8")).toContain("- Two");
  expect(readFileSync(join(stage.dir, "CHANGELOG.md"), "utf8")).not.toContain("Unmerged work");
  // The invoking checkout keeps its branch and its uncommitted edit.
  expect(await git(mine, "branch", "--show-current")).toBe("feature");
  expect(await git(mine, "status", "--porcelain")).toBe("M CHANGELOG.md");
  await stage.remove();
  expect(existsSync(stage.dir)).toBe(false);
  expect(await git(mine, "worktree", "list")).not.toContain(stage.dir);
});

test("preparation works while another worktree has main checked out", async () => {
  const { mine, tip } = await repos();
  await git(mine, "worktree", "add", "--quiet", join(mine, "..", "holder"), "main");
  const stage = await stageMain(mine);
  expect(stage.base).toBe(tip);
  await stage.remove();
});
