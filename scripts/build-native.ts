#!/usr/bin/env bun
// Compiles the standby microphone's helper (native/standby-mic.m, docs/architecture.md) to
// build-native/, from where electrobun.config.ts copies it into the app. macOS only; skipped when
// it's newer than its source.
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
export const HELPER = join(root, "build-native/standby-mic");

/** Builds the helper if its source changed. False where it can't be built (not a Mac). */
export function buildNative(): boolean {
	if (process.platform !== "darwin") return false;
	const source = join(root, "native/standby-mic.m");
	if (existsSync(HELPER) && statSync(HELPER).mtimeMs >= Math.max(statSync(source).mtimeMs, statSync(import.meta.path).mtimeMs)) return true;
	mkdirSync(join(root, "build-native"), { recursive: true });
	const frameworks = ["AVFoundation", "AppKit", "AudioToolbox", "CoreAudio", "IOKit", "Foundation"].flatMap((f) => ["-framework", f]);
	const run = Bun.spawnSync(["/usr/bin/clang", "-fobjc-arc", "-O2", "-Wall", "-Wextra", "-Wno-unused-parameter", "-mmacosx-version-min=14.0", ...frameworks, source, "-o", HELPER], { stdout: "inherit", stderr: "inherit" });
	if (run.exitCode !== 0) throw new Error("Couldn't build native/standby-mic.m (it needs Xcode's command line tools)");
	return true;
}

if (import.meta.main) console.log(buildNative() ? `Built ${HELPER}` : "The standby microphone's helper is built on macOS only.");
