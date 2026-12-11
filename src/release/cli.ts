#!/usr/bin/env bun
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import {
  HOST_VERSION,
  freeze,
  json,
  prepareNotes,
  releaseNotes,
  requestFile,
  run,
  save,
  tagOf,
  validateRequest,
  verifyFrozen,
  verifyPlugin,
  type Product,
  type ReleaseConfig,
  type Request,
} from "./core";
import { authorizedSource, dispatchRetry, planRelease, resolveRetrySource, github, publish } from "./github";

const help = `Toolbelt releases (non-interactive)
Prepare: bun run release:<app|sdk|plugin> --version X.Y.Z --channel stable|prerelease [--check]
Retry:   bun run release:<app|sdk|plugin>:retry --tag <tag> [--pr <merged-release-PR> | --source <exact-merge-SHA>]
Preparation writes a release branch/version/changelog PR from current origin/main, in a temporary
worktree: run it from any checkout. --check builds that version there without writing to GitHub.
Merging the validated release PR authorizes CI publication. Retry resumes that authorization.
Local build commands do not publish. No bare release command is supported.`;
function args(input: string[]) {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < input.length; i++) {
    const key = input[i]!;
    if (
      !["--version", "--channel", "--tag", "--check", "--pr", "--source"].includes(key) ||
      flags[key] !== undefined
    )
      throw Error(help);
    if (key === "--check") flags[key] = true;
    else {
      const value = input[++i];
      if (!value || value.startsWith("--")) throw Error(help);
      flags[key] = value;
    }
  }
  return flags;
}
async function configAt(root = process.cwd()): Promise<ReleaseConfig> {
  const config = (
    await import(pathToFileURL(join(root, "release.config.ts")).href)
  ).default as ReleaseConfig;
  const remote = await run(["git", "remote", "get-url", "origin"], root);
  if (
    !remote.replace(/\.git$/, "").endsWith("/" + config.repo) &&
    !remote.replace(/\.git$/, "").endsWith(":" + config.repo)
  )
    throw Error("Git origin does not match release.config.ts");
  return config;
}
/**
 * A temporary detached worktree of the repository at `root`, at `origin/main` as just fetched:
 * where preparation and `--check` work, so a release always starts from exactly what's merged,
 * whatever the invoking checkout holds (a feature branch, local edits, a stale main). The
 * invoking checkout is never changed. `remove` takes the worktree away again.
 */
export async function stageMain(root = process.cwd()) {
  await run(["git", "fetch", "--quiet", "origin", "main"], root);
  const base = await run(["git", "rev-parse", "origin/main"], root);
  const dir = join(mkdtempSync(join(tmpdir(), "toolbelt-release-")), "source");
  await run(["git", "worktree", "add", "--quiet", "--detach", dir, base], root);
  return {
    dir,
    base,
    async remove() {
      await run(["git", "worktree", "remove", "--force", dir], root).catch(() => {});
      rmSync(resolve(dir, ".."), { recursive: true, force: true });
      await run(["git", "worktree", "prune"], root).catch(() => {});
    },
  };
}
async function unique(gh: Awaited<ReturnType<typeof github>>, r: Request) {
  if (
    (await gh.request(`git/ref/tags/${tagOf(r)}`)) ||
    (await gh.release(tagOf(r)))
  )
    throw Error("Version/tag already exists; use a new release version");
}
async function build(config: ReleaseConfig, r: Request) {
  const product = config.products[r.product]!;
  if (product.version() !== r.version)
    throw Error("Requested version differs from committed source");
  if (r.product === "plugin" && json("package.json").version !== r.version)
    throw Error("Plugin package/manifest versions differ");
  await run(["bun", "install", "--frozen-lockfile"]);
  if (product.validate) await product.validate();
  else {
    await run(["bun", "run", "typecheck"]);
    await run(["bun", "test"]);
  }
  return product.build();
}
async function prepare(
  config: ReleaseConfig,
  product: Product,
  flags: Record<string, string | boolean>,
) {
  if (!flags["--version"] || !flags["--channel"] || Object.keys(flags).some(key => !["--version", "--channel", "--check"].includes(key)))
    throw Error(help);
  const r = validateRequest(
    {
      format: 1,
      repo: config.repo,
      product,
      version: flags["--version"],
      channel: flags["--channel"],
    },
    config,
  );
  if (!config.products[product]) throw Error(`No ${product} product in release.config.ts`);
  const gh = await github(config.repo);
  await unique(gh, r);
  const branch = `release/${product}-${r.version}`;
  const existing = await gh.request(
    `pulls?state=open&head=${encodeURIComponent(config.repo.split("/")[0] + ":" + branch)}&base=main`,
  );
  if (existing?.length && !flags["--check"]) {
    const content = await gh.request(
      "contents/" + requestFile + "?ref=" + encodeURIComponent(branch),
    );
    const prior =
      content &&
      validateRequest(
        JSON.parse(Buffer.from(content.content, "base64").toString()),
        config,
      );
    if (
      !prior ||
      prior.channel !== r.channel ||
      prior.product !== r.product ||
      prior.version !== r.version
    )
      throw Error("Existing PR request conflicts");
    console.log(existing[0].html_url);
    return;
  }
  const root = process.cwd();
  const stage = await stageMain(root);
  try {
    process.chdir(stage.dir);
    await run(["bun", "install", "--frozen-lockfile"]);
    const staged = await configAt(stage.dir),
      adapter = staged.products[product]!;
    if (Bun.semver.order(r.version, adapter.version()) <= 0)
      throw Error("Choose a version newer than the current product version");
    const notes = prepareNotes(readFileSync(adapter.changelog, "utf8"), r.version);
    if (flags["--check"]) {
      await adapter.setVersion(r.version);
      writeFileSync(adapter.changelog, notes);
      const paths = await build(staged, r);
      console.log(
        `Validated ${tagOf(r)} from origin/main ${stage.base.slice(0, 7)}: ${paths.length} artifacts; nothing written to GitHub`,
      );
      return;
    }
    // A release branch already pushed, without its PR (the PR step failed): reuse it when it
    // holds this request on top of current main; anything else needs a person to look.
    const pushed = await run(["git", "ls-remote", "--heads", "origin", branch]);
    if (pushed) {
      await run(["git", "fetch", "--quiet", "origin", `refs/heads/${branch}`]);
      const request = await run(["git", "show", `FETCH_HEAD:${requestFile}`]).catch(() => "");
      const parent = await run(["git", "rev-parse", "FETCH_HEAD^"]).catch(() => "");
      let same = false;
      try {
        const prior = validateRequest(JSON.parse(request), staged);
        same = prior.product === r.product && prior.version === r.version && prior.channel === r.channel;
      } catch {}
      if (!same || parent !== stage.base)
        throw Error(`Branch ${branch} already exists on GitHub without a PR and doesn't match this request on current main; delete it or choose another version`);
      // Its notes are the branch's, as pushed.
      await run(["git", "checkout", "--quiet", "--detach", "FETCH_HEAD"]);
    } else {
      await adapter.setVersion(r.version);
      writeFileSync(adapter.changelog, notes);
      save(requestFile, r);
      // Version sources the lockfile records stay in step.
      await run(["bun", "install", "--frozen-lockfile"]);
      await run(["git", "add", "-u"]);
      await run(["git", "add", requestFile]);
      await run([
        "git",
        "commit",
        "-m",
        `release: ${product} ${r.version} (${r.channel})`,
      ]);
      await run(["git", "push", "origin", `HEAD:refs/heads/${branch}`]);
    }
    await openPR(branch, r, product, readFileSync(adapter.changelog, "utf8"), config);
  } finally {
    process.chdir(root);
    await stage.remove();
  }
}
async function openPR(
  branch: string,
  r: Request,
  product: Product,
  changelog: string,
  config: ReleaseConfig,
) {
  const body = join(
    mkdtempSync(join(tmpdir(), "toolbelt-release-pr-")),
    "body.md",
  );
  try {
    writeFileSync(
      body,
      `Release ${product} ${r.version} (${r.channel}) from ${config.repo}.\n\nMerging this PR authorizes CI to build its merge commit and publish ${tagOf(r)}. ${product === "sdk" || r.channel === "prerelease" ? "The app Latest feed stays unchanged." : "The repository Latest feed advances."}\n\n${releaseNotes(changelog, r.version)}`,
    );
    console.log(
      await run([
        "gh",
        "pr",
        "create",
        "--repo",
        config.repo,
        "--base",
        "main",
        "--head",
        branch,
        "--title",
        `release: ${product} ${r.version}`,
        "--body-file",
        body,
      ]),
    );
  } finally {
    rmSync(resolve(body, ".."), { recursive: true, force: true });
  }
}
async function output(values: Record<string, string>) {
  const path = process.env.GITHUB_OUTPUT;
  for (const [k, v] of Object.entries(values)) {
    if (/[\r\n]/.test(v)) throw Error("Invalid workflow output");
    if (path) writeFileSync(path, `${k}=${v}\n`, { flag: "a" });
    else console.log(`${k}=${v}`);
  }
}
export async function main(argv = process.argv.slice(2)) {
  if (!argv.length || argv.includes("--help")) {
    console.log(help);
    if (!argv.length) process.exitCode = 1;
    return;
  }
  const [command, ...input] = argv;
  if (["app", "sdk", "plugin"].includes(command!)) {
    const f = args(input);
    if (!f["--version"] || !f["--channel"]) throw Error(help);
  }
  const config = await configAt();
  if (["app", "sdk", "plugin"].includes(command!))
    return prepare(config, command as Product, args(input));
  if (command?.endsWith(":retry")) {
    const flags = args(input),
      product = command.split(":")[0];
    if (
      !flags["--tag"] ||
      Object.keys(flags).some(key => !["--tag", "--pr", "--source"].includes(key)) ||
      !["app", "sdk", "plugin"].includes(product!)
    )
      throw Error(help);
    const gh = await github(config.repo),
      tag = String(flags["--tag"]);
    const { release } = await dispatchRetry(gh, config, {
      tag, product: product as Product,
      ...(flags["--pr"] !== undefined ? { pr: String(flags["--pr"]) } : {}),
      ...(flags["--source"] !== undefined ? { source: String(flags["--source"]) } : {}),
    });
    console.log(
      `CI retry requested for ${tag}${release && !release.draft ? " (will verify the immutable published release)" : ""}`,
    );
    return;
  }
  if (command === "validate-request") {
    const changed = await run([
      "git",
      "diff",
      "--name-only",
      "origin/main...HEAD",
    ]);
    if (!changed.split("\n").includes(requestFile)) return;
    const r = validateRequest(json(requestFile), config),
      adapter = config.products[r.product]!;
    if (
      adapter.version() !== r.version ||
      (r.product === "plugin" && json("package.json").version !== r.version)
    )
      throw Error("Release version sources disagree");
    releaseNotes(readFileSync(adapter.changelog, "utf8"), r.version);
    console.log("Release request validated; merging authorizes publication");
    return;
  }
  if (command === "ci-plan") {
    if (
      !process.env.GITHUB_ACTIONS ||
      process.env.GITHUB_REPOSITORY !== config.repo ||
      process.env.GITHUB_REF !== "refs/heads/main"
    )
      throw Error("CI command requires the owning main workflow");
    const gh = await github(config.repo);
    let source = process.env.GITHUB_SHA!;
    const event = json(process.env.GITHUB_EVENT_PATH!);
    const retryTag = event.inputs?.tag;
    if (event.inputs?.source && !retryTag) throw Error("Retry source requires an expected tag");
    let r: Request | null;
    if (retryTag) {
      const resolved = await resolveRetrySource(gh, config, {
        tag: retryTag,
        ...(event.inputs?.source ? { source: event.inputs.source } : {}),
      });
      source = resolved.source;
      r = resolved.request;
    } else r = await authorizedSource(gh, source, config);
    if (!r) {
      await output({ release: "false" });
      return;
    }
    const { candidate } = await planRelease(gh, source, r);
    await output({
      release: "true",
      source,
      tag: tagOf(r),
      product: r.product,
      artifact: candidate ? String(candidate.id) : "",
      artifact_run: candidate ? String(candidate.workflow_run.id) : "",
      reuse: candidate ? "true" : "false",
    });
    return;
  }
  if (command === "ci-build") {
    const r = validateRequest(json(requestFile), config),
      source = await run(["git", "rev-parse", "HEAD"]);
    if (!process.env.GITHUB_ACTIONS) throw Error("Candidate builds run in CI");
    const paths = await build(config, r);
    const notes =
      releaseNotes(
        readFileSync(config.products[r.product]!.changelog, "utf8"),
        r.version,
      ) +
      (r.product === "app"
        ? "\n\n## Downloads\n\nDownload the Toolbelt app DMG. Test unreleased plugins in its plugin development mode. Apps are ad-hoc signed, not notarized. SDK archives are published separately under sdk-v tags.\n"
        : "");
    freeze(r, source, paths, notes, "release-candidate");
    return;
  }
  if (command === "ci-publish") {
    if (
      !process.env.GITHUB_ACTIONS ||
      process.env.GITHUB_REPOSITORY !== config.repo
    )
      throw Error("Publication only runs in the owning CI workflow");
    const record = verifyFrozen("release-candidate", config);
    if ((await run(["git", "rev-parse", "HEAD"])) !== record.source)
      throw Error("Checkout and frozen source differ");
    return publish(await github(config.repo), "release-candidate", config);
  }
  if (command === "verify-target") {
    const record = verifyFrozen("release-candidate", config);
    if ((await run(["git", "rev-parse", "HEAD"])) !== record.source)
      throw Error("Native verification source mismatch");
    const descriptor = json("release-candidate/toolbelt-release.json");
    const target = `${process.platform}-${process.arch}`;
    const item = descriptor.packages.find(
      (p: any) => p.target === target || p.target === "portable",
    );
    if (!item) throw Error("No package for native runner");
    await verifyPlugin(
      join("release-candidate", item.asset),
      config.hostVersion ?? HOST_VERSION,
      {
        repo: descriptor.repo,
        version: descriptor.version,
        target: item.target,
      },
    );
    return;
  }
  throw Error(help);
}
if (import.meta.main)
  main().catch((error) => {
    console.error(`Release stopped: ${error.message}`);
    process.exitCode = 1;
  });
