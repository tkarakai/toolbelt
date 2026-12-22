import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  cpSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  BUNDLE_ID,
  INTERVAL,
  SOON,
  Updater,
  bundleOf,
  installProblem,
  isDue,
  isNewer,
  parseRelease,
  releaseNotes,
  smoothSpeed,
  type UpdateState,
  type Shell,
} from "../src/bun/updater";

const release = (over: Record<string, unknown> = {}) => ({
  tag_name: "v0.2.0",
  html_url: "https://github.com/tkarakai/toolbelt/releases/tag/v0.2.0",
  published_at: "2026-11-01T10:00:00Z",
  body: "### Added\n\n- Updates itself\n\n## Downloads\n\nDrag it to Applications.",
  assets: [
    {
      name: "Toolbelt-0.2.0-arm64.dmg",
      size: 1234,
      browser_download_url: "https://example.test/Toolbelt-0.2.0-arm64.dmg",
      digest: "sha256:ABCDEF",
    },
    {
      name: "other.zip",
      size: 1,
      browser_download_url: "https://example.test/other.zip",
    },
  ],
  ...over,
});

describe("parsing", () => {
  test("a GitHub release", () => {
    expect(parseRelease(release())).toEqual({
      version: "0.2.0",
      notes: "### Added\n\n- Updates itself",
      page: "https://github.com/tkarakai/toolbelt/releases/tag/v0.2.0",
      dmg: "https://example.test/Toolbelt-0.2.0-arm64.dmg",
      size: 1234,
      sha256: "abcdef",
      commit: null,
      published: Date.parse("2026-11-01T10:00:00Z"),
    });
  });
  test("the source commit, when the release records an exact one", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(parseRelease(release({ target_commitish: sha })).commit).toBe(sha);
    expect(parseRelease(release({ target_commitish: "main" })).commit).toBeNull();
    expect(parseRelease(release({ target_commitish: sha.toUpperCase() })).commit).toBeNull();
  });
  test("no v prefix, no digest, no date", () => {
    const r = parseRelease(
      release({
        tag_name: "1.0.0",
        published_at: null,
        assets: [
          {
            name: "Toolbelt-1.0.0-arm64.dmg",
            size: 5,
            browser_download_url: "u",
          },
        ],
      }),
    );
    expect(r).toMatchObject({
      version: "1.0.0",
      sha256: null,
      published: null,
    });
  });
  test("no disk image", () => {
    expect(() => parseRelease(release({ assets: [] }))).toThrow(
      "The release has no disk image",
    );
    expect(() => parseRelease({ message: "Not Found" })).toThrow(
      "isn't a release",
    );
  });
  test("notes stop at Downloads", () => {
    expect(releaseNotes("a\n\n## Downloads\nb")).toBe("a");
    expect(releaseNotes("  just notes \n")).toBe("just notes");
    expect(releaseNotes(null)).toBe("");
  });
});

test("isNewer", () => {
  expect(isNewer("0.2.0", "0.1.9")).toBe(true);
  expect(isNewer("0.10.0", "0.9.0")).toBe(true);
  expect(isNewer("1.0.0", "1.0.0")).toBe(false);
  expect(isNewer("1.0.1", "1.0.0")).toBe(true);
  expect(isNewer("1.2.3", "1.2.3-rc.1")).toBe(true);
  expect(isNewer("1.2.3-rc.2", "1.2.3-rc.1")).toBe(true);
  expect(isNewer("1.2.3-rc.10", "1.2.3-rc.2")).toBe(true);
  expect(isNewer("1.2.3-dev", "1.2.3")).toBe(false);
  expect(isNewer("1.2.3", "1.2.4")).toBe(false);
  expect(isNewer("0.0.0", "0.0.0")).toBe(false);
});

test("schedule", () => {
  expect(isDue(null, 0)).toBe(true);
  expect(isDue(0, INTERVAL - 1)).toBe(false);
  expect(isDue(0, INTERVAL)).toBe(true);
  expect(isDue(0, SOON - 1, SOON)).toBe(false);
  expect(isDue(0, SOON, SOON)).toBe(true);
});

test("speed smoothing", () => {
  expect(smoothSpeed(0, 100)).toBe(100);
  expect(smoothSpeed(100, 200)).toBe(130);
});

test("bundle path and install problems", () => {
  expect(bundleOf("/Applications/Toolbelt.app/Contents/MacOS/bun")).toBe(
    "/Applications/Toolbelt.app",
  );
  expect(bundleOf("/opt/homebrew/bin/bun")).toBeNull();
  const yes = () => true;
  expect(installProblem("/Applications/Toolbelt.app", yes)).toBeNull();
  expect(installProblem(null, yes)).toContain("isn't an app bundle");
  expect(
    installProblem(
      "/private/var/folders/x/AppTranslocation/ABC/d/Toolbelt.app",
      yes,
    ),
  ).toContain("Applications folder");
  expect(installProblem("/Volumes/Toolbelt/Toolbelt.app", yes)).toContain(
    "Applications folder",
  );
  expect(installProblem("/Applications/Toolbelt.app", () => false)).toBe(
    "ToolBelt can't write to /Applications.",
  );
});

// ── the updater, with a fake network and shell ───────────────────────────
const dirs: string[] = [];
afterEach(() =>
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })),
);
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "tb-updater-test-"));
  dirs.push(d);
  return d;
};

function setup(
  opts: {
    version?: string;
    channel?: string;
    feed?: string;
    dmg?: Uint8Array;
    info?: Record<string, unknown>;
    feedStatus?: number;
    sha?: string;
  } = {},
) {
  const dir = tmp();
  const app = join(dir, "Apps/Toolbelt.app");
  mkdirSync(join(app, "Contents"), { recursive: true });
  writeFileSync(join(app, "Contents/which"), "old");
  const dmgBytes = opts.dmg ?? new Uint8Array(300_000).fill(7);
  const digest =
    opts.sha ?? createHash("sha256").update(dmgBytes).digest("hex");
  const rel = release({
    assets: [
      {
        name: "Toolbelt-0.2.0-arm64.dmg",
        size: dmgBytes.length,
        browser_download_url: "https://example.test/dmg",
        digest: `sha256:${digest}`,
      },
    ],
  });
  const calls: string[][] = [];
  const states: UpdateState[] = [];
  let relaunched: string | null = null;
  const fakeFetch = (async (url: string) => {
    if (url === "https://example.test/dmg") {
      // In chunks, a little apart, like a real download.
      const body = new ReadableStream<Uint8Array>({
        async start(c) {
          for (let i = 0; i < dmgBytes.length; i += 100_000) {
            c.enqueue(dmgBytes.subarray(i, i + 100_000));
            await Bun.sleep(1);
          }
          c.close();
        },
      });
      return new Response(body, {
        headers: { "content-length": String(dmgBytes.length) },
      });
    }
    return Response.json(rel, { status: opts.feedStatus ?? 200 });
  }) as unknown as typeof fetch;
  const fakeSh: Shell = async (exe, ...args) => {
    calls.push([exe, ...args]);
    if (exe.endsWith("hdiutil") && args[0] === "attach") {
      const mnt = args[args.indexOf("-mountpoint") + 1];
      mkdirSync(join(mnt, "Toolbelt.app/Contents"), { recursive: true });
      writeFileSync(join(mnt, "Toolbelt.app/Contents/which"), "new");
    }
    if (exe.endsWith("ditto")) cpSync(args[0], args[1], { recursive: true });
    return "";
  };
  let now = 1_000_000_000_000;
  const u = new Updater({
    version: opts.version ?? "0.1.0",
    channel: opts.channel ?? "stable",
    feed: opts.feed,
    stateFile: join(dir, "config/update.json"),
    appPath: app,
    onChange: (s) => states.push(s),
    relaunch: (p) => void (relaunched = p),
    fetch: fakeFetch,
    sh: fakeSh,
    now: () => now,
    readInfo: async () =>
      opts.info ?? {
        CFBundleIdentifier: BUNDLE_ID,
        CFBundleShortVersionString: "0.2.0",
      },
    relaunchDelay: 0,
  });
  return {
    u,
    dir,
    app,
    calls,
    states,
    relaunched: () => relaunched,
    advance: (ms: number) => (now += ms),
  };
}

describe("updater", () => {
  test("dev builds allow manual release checks without scheduling or installing app updates", async () => {
    const { u, calls, relaunched, advance } = setup({ channel: "dev" });
    await u.check("scheduled");
    expect(u.state().githubHistory).toHaveLength(0);
    await u.check();
    expect(u.state().lastChecked).not.toBeNull();
    expect(u.state().available?.version).toBe("0.2.0");
    // The latest release, then the release list for its notes since the installed version.
    expect(u.state().githubHistory).toHaveLength(2);
    advance(24 * 3600_000);
    expect(u.checkIfDue()).toBe(false);
    await u.install();
    expect(calls).toHaveLength(0);
    expect(relaunched()).toBeNull();
    expect(u.state().phase.kind).toBe("idle");
  });

  test("manual dev checks still respect the GitHub cooldown", async () => {
    const { u, advance } = setup({ channel: "dev", feedStatus: 429 });
    await u.check();
    expect(u.state().retryAt).toBeDefined();
    expect(u.state().githubHistory).toHaveLength(1);
    await u.check();
    expect(u.state().githubHistory).toHaveLength(1);
    advance(60_000);
    await u.check();
    expect(u.state().githubHistory).toHaveLength(2);
  });

  test("dev builds don't update, unless a feed is set", () => {
    expect(setup({ channel: "dev" }).u.enabled).toBe(false);
    expect(setup({ channel: "dev" }).u.checkIfDue()).toBe(false);
    expect(
      setup({ channel: "dev", feed: "http://127.0.0.1:1/release.json" }).u
        .enabled,
    ).toBe(true);
    expect(setup({ channel: "stable" }).u.enabled).toBe(true);
  });

  test("check finds a newer release and remembers when", async () => {
    const { u, dir } = setup();
    await u.check();
    const s = u.state();
    expect(s.available?.version).toBe("0.2.0");
    expect(s.lastError).toBeNull();
    expect(s.lastChecked).not.toBeNull();
    expect(
      JSON.parse(readFileSync(join(dir, "config/update.json"), "utf8")),
    ).toMatchObject({ lastChecked: s.lastChecked, lastAttempt: s.lastChecked });
  });

  test("up to date: latest known, nothing available", async () => {
    const { u } = setup({ version: "0.2.0" });
    await u.check();
    expect(u.state()).toMatchObject({
      available: null,
      latest: { version: "0.2.0" },
    });
  });

  test("a failed check keeps the error and counts as an attempt", async () => {
    const { u, advance } = setup({ feedStatus: 403 });
    await u.check();
    expect(u.state()).toMatchObject({
      lastError: "GitHub refused the release request.",
      lastChecked: null,
    });
    expect(u.checkIfDue()).toBe(false); // waits for the next regular check
    advance(INTERVAL);
    expect(u.checkIfDue()).toBe(true);
  });

  test("installs: downloads, verifies, swaps the bundle, relaunches", async () => {
    const { u, app, calls, states, relaunched } = setup();
    await u.check();
    await u.install();
    expect(
      states.map((s) => s.phase.kind).filter((k, i, a) => k !== a[i - 1]),
    ).toEqual([
      "idle",
      "downloading",
      "verifying",
      "installing",
      "relaunching",
    ]);
    const last = states
      .filter((s) => s.phase.kind === "downloading")
      .at(-1)!.phase;
    expect(last).toMatchObject({ received: 300_000, total: 300_000 });
    expect(readFileSync(join(app, "Contents/which"), "utf8")).toBe("new");
    expect(relaunched()).toBe(app);
    expect(calls.map((c) => c[0].split("/").pop() + " " + c[1])).toEqual([
      "hdiutil attach",
      "codesign --verify",
      "ditto " + calls[2][1],
      "xattr -dr",
      "hdiutil detach",
    ]);
    // Nothing left behind next to the app.
    expect(require("node:fs").readdirSync(join(app, "..")).sort()).toEqual([
      "Toolbelt.app",
    ]);
  });

  test("a damaged download fails and changes nothing", async () => {
    const { u, app, relaunched } = setup({ sha: "00".repeat(32) });
    await u.check();
    await u.install();
    expect(u.state().phase).toEqual({
      kind: "failed",
      message: "The download is damaged (checksum mismatch). Try again.",
    });
    expect(readFileSync(join(app, "Contents/which"), "utf8")).toBe("old");
    expect(relaunched()).toBeNull();
    u.dismiss();
    expect(u.state().phase.kind).toBe("idle");
  });

  test("refuses a disk image with another app or version", async () => {
    for (const [info, msg] of [
      [
        {
          CFBundleIdentifier: "com.example.other",
          CFBundleShortVersionString: "0.2.0",
        },
        "a different app",
      ],
      [
        { CFBundleIdentifier: BUNDLE_ID, CFBundleShortVersionString: "0.1.5" },
        "a different version",
      ],
    ] as const) {
      const { u, app, calls } = setup({ info });
      await u.check();
      await u.install();
      expect(u.state().phase).toMatchObject({ kind: "failed" });
      expect((u.state().phase as { message: string }).message).toContain(msg);
      expect(readFileSync(join(app, "Contents/which"), "utf8")).toBe("old");
      expect(calls.at(-1)?.slice(0, 2)).toEqual(["/usr/bin/hdiutil", "detach"]); // unmounted
    }
  });

  test("refuses when the app's folder isn't writable", async () => {
    const s = setup();
    const u = new Updater({
      ...(s.u as unknown as { o: object }).o,
      writable: () => false,
    } as never);
    await u.check();
    await u.install();
    expect(u.state().phase).toMatchObject({
      kind: "failed",
      message: expect.stringContaining("can't write to"),
    });
    expect(existsSync(s.app)).toBe(true);
  });

  test("cancel during the download goes back to idle", async () => {
    const { u, app } = setup({ dmg: new Uint8Array(5_000_000) });
    await u.check();
    const run = u.install();
    await Bun.sleep(5);
    expect(u.state().phase.kind).toBe("downloading");
    u.cancel();
    await run;
    expect(u.state().phase.kind).toBe("idle");
    expect(readFileSync(join(app, "Contents/which"), "utf8")).toBe("old");
  });
  test("busy plugin preparation defers app replacement and resumes prepared tools", async () => {
    const s = setup();
    let resumed = 0;
    const u = new Updater({
      ...(s.u as unknown as { o: object }).o,
      prepareInstall: async () => {
        throw new Error("upkeep busy software update");
      },
      resumeInstall: async () => {
        resumed++;
      },
    } as never);
    await u.check();
    await u.install();
    expect(u.state().phase).toMatchObject({
      kind: "failed",
      message: expect.stringContaining("upkeep busy"),
    });
    expect(readFileSync(join(s.app, "Contents/which"), "utf8")).toBe("old");
    expect(resumed).toBe(1);
    expect(s.relaunched()).toBeNull();
  });
});

test("the first launch after an upgrade reports the previous version once", () => {
  const dir = mkdtempSync(join(tmpdir(), "tb-upgraded-"));
  try {
    const stateFile = join(dir, "update.json");
    const launch = (version: string, channel = "stable") => {
      const changes: UpdateState[] = [];
      const u = new Updater({ version, channel, stateFile, appPath: null, onChange: (s) => changes.push(s), relaunch: () => {}, fetch: (async () => Response.json({})) as unknown as typeof fetch });
      return { u, changes };
    };
    expect(launch("0.1.0").u.state().updatedFrom).toBeNull(); // first install: nothing to compare
    expect(JSON.parse(readFileSync(stateFile, "utf8")).ranVersion).toBe("0.1.0");
    const { u, changes } = launch("0.2.0");
    expect(u.state().updatedFrom).toBe("0.1.0");
    u.acknowledgeUpdated();
    expect(u.state().updatedFrom).toBeNull();
    expect(changes.at(-1)?.updatedFrom).toBeNull();
    expect(launch("0.2.0").u.state().updatedFrom).toBeNull(); // a plain restart
    expect(launch("0.1.5").u.state().updatedFrom).toBeNull(); // a downgrade isn't an upgrade
    expect(launch("0.3.0", "dev").u.state().updatedFrom).toBeNull(); // builds that can't update stay quiet
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("release checks retain dated results and ETags through failure and restart, and enforce cooldowns", async () => {
  const dir = tmp();
  let now = 1800000000000;
  const metadata = release();
  metadata.assets[0]!.digest = "sha256:" + "a".repeat(64);
  const replies = [Response.json(metadata, {headers:{etag:'"release"'}}), Response.json({message:"secondary rate limit"},{status:429,headers:{"retry-after":"120"}}), new Response(null,{status:304})];
  const headers: Headers[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    if (url.includes("?per_page=")) return Response.json([]);
    headers.push(new Headers(init.headers)); return replies.shift()!;
  }) as typeof fetch;
  const options = {version:"0.1.0",channel:"stable",stateFile:join(dir,"update.json"),appPath:null,onChange:()=>{},relaunch:()=>{},fetch:fetcher,now:()=>now};
  const first = new Updater(options);
  await first.check();
  const checkedAt = first.state().lastChecked;
  now += 1000;
  await first.check();
  expect(first.state().failure?.kind).toBe("throttled");
  expect(first.state().available?.version).toBe("0.2.0");
  expect(first.state().lastChecked).toBe(checkedAt);
  const restored = new Updater(options);
  expect(restored.state().available?.version).toBe("0.2.0");
  expect(restored.state().lastChecked).toBe(checkedAt);
  await restored.check();
  expect(restored.checkIfDue(0)).toBe(false);
  expect(headers.length).toBe(2);
  now += 120000;
  await restored.check();
  expect(headers[2]!.get("if-none-match")).toBe('"release"');
  expect(restored.state().lastChecked).toBe(now);
  expect(restored.state().failure).toBeUndefined();
});

describe("release notes since the installed version", () => {
  const dmg = (v: string) => [{ name: `Toolbelt-${v}-arm64.dmg`, size: 5, browser_download_url: `https://example.test/${v}.dmg` }];
  const listed = (tag: string, over: Record<string, unknown> = {}) => ({
    tag_name: tag,
    html_url: `https://github.com/tkarakai/toolbelt/releases/tag/${tag}`,
    published_at: "2026-11-01T10:00:00Z",
    body: `- Notes of ${tag}\n\n## Downloads\n\nDrag it to Applications.`,
    assets: [],
    ...over,
  });
  const list = [
    listed("v0.4.0"), listed("sdk-v0.9.0"), listed("v0.4.0-beta.1", { prerelease: true }),
    listed("v0.3.1"), listed("v0.3.0"), listed("v0.3.0-draft", { draft: true }), listed("v0.2.0"), listed("v0.1.0"),
  ];
  function updater(version: string, answers: { latest: unknown; list: unknown }, dir = tmp()) {
    const urls: string[] = [];
    const u = new Updater({
      version, channel: "stable", stateFile: join(dir, "update.json"), appPath: null, onChange: () => {}, relaunch: () => {},
      now: () => 1_800_000_000_000,
      fetch: (async (url: string) => {
        urls.push(url);
        return Response.json(url.includes("?per_page=") ? answers.list : answers.latest);
      }) as unknown as typeof fetch,
    });
    return { u, urls, dir };
  }

  test("every app release after the installed one, newest first, without other products, drafts or prereleases", async () => {
    const { u, urls, dir } = updater("0.2.0", { latest: release({ tag_name: "v0.4.0", assets: dmg("0.4.0") }), list });
    await u.check();
    expect(urls).toEqual([
      "https://api.github.com/repos/tkarakai/toolbelt/releases/latest",
      "https://api.github.com/repos/tkarakai/toolbelt/releases?per_page=100",
    ]);
    const history = u.state().history!;
    expect(history.entries.map((e) => e.version)).toEqual(["0.4.0", "0.3.1", "0.3.0"]);
    expect(history.entries[1]).toEqual({
      version: "0.3.1", notes: "- Notes of v0.3.1",
      page: "https://github.com/tkarakai/toolbelt/releases/tag/v0.3.1", published: Date.parse("2026-11-01T10:00:00Z"),
    });
    expect(history.incomplete).toBeUndefined();
    expect(history.releases).toBe("https://github.com/tkarakai/toolbelt/releases");
    // A later check of the same release doesn't read the list again; a restart keeps it.
    await u.check();
    expect(urls).toHaveLength(3);
    expect(updater("0.3.0", { latest: null, list: null }, dir).u.state().history!.entries.map((e) => e.version)).toEqual(["0.4.0", "0.3.1"]);
  });

  test("a failed or unusable list leaves the latest release's own notes", async () => {
    const { u } = updater("0.2.0", { latest: release({ tag_name: "v0.4.0", assets: dmg("0.4.0") }), list: { message: "nope" } });
    await u.check();
    expect(u.state().available?.version).toBe("0.4.0");
    expect(u.state().history).toBeNull();
  });

  test("a full page that ends before the installed version is marked incomplete", async () => {
    const many = Array.from({ length: 100 }, (_, i) => listed(`v1.0.${100 - i}`));
    const { u } = updater("0.2.0", { latest: release({ tag_name: "v1.0.100", assets: dmg("1.0.100") }), list: many });
    await u.check();
    expect(u.state().history).toMatchObject({ incomplete: true });
    expect(u.state().history!.entries).toHaveLength(100);
  });

  test("no list is read when nothing is newer, or for a feed that isn't GitHub's latest release", async () => {
    const current = updater("0.4.0", { latest: release({ tag_name: "v0.4.0", assets: dmg("0.4.0") }), list });
    await current.u.check();
    expect(current.urls).toHaveLength(1);
    const dir = tmp(), urls: string[] = [];
    const custom = new Updater({
      version: "0.2.0", channel: "stable", feed: "http://127.0.0.1:9/release.json", stateFile: join(dir, "update.json"), appPath: null,
      onChange: () => {}, relaunch: () => {}, now: () => 1_800_000_000_000,
      fetch: (async (url: string) => { urls.push(url); return Response.json(release({ tag_name: "v0.4.0", assets: dmg("0.4.0") })); }) as unknown as typeof fetch,
    });
    await custom.check();
    expect(urls).toEqual(["http://127.0.0.1:9/release.json"]);
    expect(custom.state().history).toBeNull();
  });
});
