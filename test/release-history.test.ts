import { expect, test } from "bun:test";
import { releasesBetween, tagVersion, validHistory } from "../src/bun/release-history";

const r = (tag: string, over: Record<string, unknown> = {}) => ({ tag_name: tag, body: `notes ${tag}`, html_url: `https://github.com/o/r/releases/tag/${tag}`, ...over });

test("tag versions: a v prefix or none; other products' tags aren't versions", () => {
  expect(tagVersion("v1.2.3")).toBe("1.2.3");
  expect(tagVersion("1.2.3-beta.1")).toBe("1.2.3-beta.1");
  expect(tagVersion("sdk-v1.2.3")).toBeNull();
  expect(tagVersion("latest")).toBeNull();
  expect(tagVersion(3)).toBeNull();
});

test("releases after the installed version up to the reviewed one, newest first", () => {
  const list = [r("v1.0.0"), r("v2.1.0"), r("v1.5.0"), r("v2.0.0"), r("v2.0.0-rc.1", { prerelease: true }), r("v1.5.0")];
  expect(releasesBetween(list, "1.0.0", "2.0.0")?.entries.map((e) => e.version)).toEqual(["2.0.0", "1.5.0"]);
  // A prerelease under review lists the prereleases since, too.
  expect(releasesBetween(list, "1.0.0", "2.0.0-rc.1")?.entries.map((e) => e.version)).toEqual(["2.0.0-rc.1", "1.5.0"]);
  expect(releasesBetween(list, "1.0.0", "2.0.0-rc.1")?.entries[0]?.prerelease).toBe(true);
  // Without the reviewed release in the list there's nothing beyond its own notes.
  expect(releasesBetween(list, "1.0.0", "3.0.0")).toBeNull();
  expect(releasesBetween({ message: "Not Found" }, "1.0.0", "2.0.0")).toBeNull();
});

test("persisted histories are checked before use", () => {
  expect(validHistory({ entries: [{ version: "1.0.0", notes: "x" }], incomplete: true })).toEqual({ entries: [{ version: "1.0.0", notes: "x" }], incomplete: true });
  expect(validHistory({ entries: [{ version: "nope", notes: "x" }] })).toBeNull();
  expect(validHistory({ entries: [{ version: "1.0.0", notes: 3 }] })).toBeNull();
  expect(validHistory(null)).toBeNull();
});
