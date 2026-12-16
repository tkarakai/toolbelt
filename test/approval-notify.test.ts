import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApprovalNotifier, approvalNotice, pushRequest, type NotifyTarget, type PushNotice } from "../src/bun/approval-notify";
import { DeviceRegistry } from "../src/bun/pairing";
import { encryptPush, loadVapid, pushSubscription, sendPush, VAPID_SUBJECT, type PushResult, type PushSubscriptionData } from "../src/bun/web-push";
import type { ApprovalNotify, ViewApproval } from "../src/shared/agents";

const dir = () => mkdtempSync(join(tmpdir(), "toolbelt-push-"));
const b64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");
const unb64 = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));

/** A browser's side of a push subscription: its key pair and auth secret. */
async function browser(endpoint = "https://web.push.apple.com/QGuQyavXutnMH") {
	const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
	const auth = crypto.getRandomValues(new Uint8Array(16));
	const subscription: PushSubscriptionData = { endpoint, keys: { p256dh: b64(await crypto.subtle.exportKey("raw", pair.publicKey)), auth: b64(auth) } };
	return { pair, auth, subscription };
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
	const key = await crypto.subtle.importKey("raw", ikm as Uint8Array<ArrayBuffer>, "HKDF", false, ["deriveBits"]);
	return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt as Uint8Array<ArrayBuffer>, info: info as Uint8Array<ArrayBuffer> }, key, bytes * 8));
}
const text = (s: string) => new TextEncoder().encode(s);
const join2 = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

/** Decrypts an aes128gcm push body as the browser does (RFC 8291). */
async function decrypt(body: Uint8Array, privateKey: CryptoKey, uaPublic: Uint8Array, auth: Uint8Array) {
	const salt = body.slice(0, 16);
	const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
	const idlen = body[20]!;
	const asPublic = body.slice(21, 21 + idlen);
	const peer = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
	const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, privateKey, 256));
	const ikm = await hkdf(auth, shared, join2(text("WebPush: info\0"), uaPublic, asPublic), 32);
	const cek = await hkdf(salt, ikm, text("Content-Encoding: aes128gcm\0"), 16);
	const nonce = await hkdf(salt, ikm, text("Content-Encoding: nonce\0"), 12);
	const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
	const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, body.slice(21 + idlen)));
	expect(plain.at(-1)).toBe(2);
	return { rs, text: new TextDecoder().decode(plain.slice(0, -1)) };
}

describe("web push encryption (RFC 8291)", () => {
	test("matches the RFC's worked example byte for byte", async () => {
		// RFC 8291, Appendix A: published test values, not secrets.
		const subscription: PushSubscriptionData = {
			endpoint: "https://web.push.apple.com/x",
			keys: { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" }, // gitleaks:allow
		};
		const asPublic = unb64("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
		const jwk = { kty: "EC", crv: "P-256", x: b64(asPublic.slice(1, 33)), y: b64(asPublic.slice(33)), d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" };
		const local = {
			privateKey: await crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
			publicKey: await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, true, []),
		};
		const body = await encryptPush(subscription, text("When I grow up, I want to be a watermelon"), local, unb64("DGv6ra1nlYgDCS1FRnbzlw"));
		expect(b64(body)).toBe(
			"DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
		);
	});

	test("a browser decrypts what the Mac sends, with a fresh key and salt each time", async () => {
		const { pair, auth, subscription } = await browser();
		const uaPublic = unb64(subscription.keys.p256dh);
		const one = await encryptPush(subscription, text('{"title":"Hi"}'));
		const two = await encryptPush(subscription, text('{"title":"Hi"}'));
		expect(b64(one.slice(0, 16))).not.toBe(b64(two.slice(0, 16)));
		expect(await decrypt(one, pair.privateKey, uaPublic, auth)).toEqual({ rs: 4096, text: '{"title":"Hi"}' });
		expect(await decrypt(two, pair.privateKey, uaPublic, auth)).toEqual({ rs: 4096, text: '{"title":"Hi"}' });
		await expect(encryptPush(subscription, new Uint8Array(4000))).rejects.toThrow("too large");
	});
});

describe("push subscriptions", () => {
	test("only a known push service's https endpoint, with well-formed keys, is accepted", async () => {
		const { subscription } = await browser();
		expect(pushSubscription(subscription)).toEqual(subscription);
		for (const endpoint of ["https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"])
			expect(pushSubscription({ ...subscription, endpoint })).not.toBeNull();
		for (const endpoint of ["http://web.push.apple.com/x", "https://evil.example/x", "https://web.push.apple.com.evil.example/x", "https://user@web.push.apple.com/x", "https://web.push.apple.com:8443/x", "not a url"])
			expect(pushSubscription({ ...subscription, endpoint })).toBeNull();
		expect(pushSubscription({ ...subscription, keys: { ...subscription.keys, auth: "short" } })).toBeNull();
		expect(pushSubscription({ ...subscription, keys: { ...subscription.keys, p256dh: b64(new Uint8Array(65)) } })).toBeNull();
		expect(pushSubscription({ endpoint: subscription.endpoint })).toBeNull();
		expect(pushSubscription(null)).toBeNull();
	});

	test("a device keeps its subscription in the devices file, and loses it when removed", async () => {
		const file = join(dir(), "remote-devices.json");
		const registry = new DeviceRegistry(file);
		registry.start();
		const a = registry.pair(registry.pairing()!.code, "iphone (Home Screen app)");
		const b = registry.pair(registry.pairing()!.code, "ipad (Home Screen app)");
		if ("error" in a || "error" in b) throw new Error("pairing failed");
		const { subscription } = await browser();
		expect(registry.setPush(a.device.id, subscription)).toBe(true);
		expect(() => registry.setPush(a.device.id, { endpoint: "https://evil.example/x", keys: subscription.keys })).toThrow();
		expect(registry.setPush("nobody", subscription)).toBe(false);
		const again = new DeviceRegistry(file);
		expect(again.pushTargets()).toEqual([{ id: a.device.id, name: "iphone (Home Screen app)", push: subscription }]);
		expect(again.list().map((d) => d.push)).toEqual([true, false]);
		// The same browser subscription moves to the device that sent it last.
		again.setPush(b.device.id, subscription);
		expect(again.pushTargets().map((t) => t.id)).toEqual([b.device.id]);
		again.setPush(b.device.id, null);
		expect(again.pushTargets()).toEqual([]);
		again.setPush(a.device.id, subscription);
		again.revoke(a.device.id);
		expect(new DeviceRegistry(file).pushTargets()).toEqual([]);
	});

	test("a malformed subscription in the file is dropped, the device kept", () => {
		const file = join(dir(), "remote-devices.json");
		Bun.write(file, JSON.stringify({ version: 1, devices: [{ id: "d", name: "iphone", tokenHash: "a".repeat(64), pairedAt: 1, lastSeen: 1, push: { endpoint: "https://evil.example/x" } }] }));
		const registry = new DeviceRegistry(file);
		expect(registry.list()).toEqual([{ id: "d", name: "iphone", pairedAt: 1, lastSeen: 1, push: false }]);
	});

	test("push requests: the Mac's key, subscribing and unsubscribing, paired devices only", async () => {
		const registry = new DeviceRegistry(join(dir(), "remote-devices.json"));
		registry.start();
		const paired = registry.pair(registry.pairing()!.code, "iphone");
		if ("error" in paired) throw new Error("pairing failed");
		const vapid = loadVapid(join(dir(), "remote-push.json"));
		let changed = 0;
		const o = { vapid, registry, changed: () => changed++ };
		const { subscription } = await browser();
		await expect(pushRequest(o, undefined, { operation: "key" })).rejects.toThrow("Only paired devices");
		expect(await pushRequest(o, paired.device.id, { operation: "key" })).toEqual({ key: (await vapid).publicKey, subscribed: false });
		expect((await pushRequest(o, paired.device.id, { operation: "subscribe", subscription })).subscribed).toBe(true);
		expect((await pushRequest(o, paired.device.id, { operation: "unsubscribe" })).subscribed).toBe(false);
		await expect(pushRequest(o, "removed", { operation: "subscribe", subscription })).rejects.toThrow("isn’t paired");
		expect(changed).toBe(2);
	});
});

describe("VAPID", () => {
	test("one key per Mac, kept owner-only; the token verifies with it and names the push service", async () => {
		const file = join(dir(), "remote-push.json");
		const vapid = await loadVapid(file);
		expect(statSync(file).mode & 0o777).toBe(0o600);
		expect(unb64(vapid.publicKey)).toHaveLength(65);
		expect((await loadVapid(file)).publicKey).toBe(vapid.publicKey);
		expect(readFileSync(file, "utf8")).toContain('"d"');
		const now = Date.UTC(2026, 11, 15, 12);
		const header = await vapid.authorization("https://web.push.apple.com", now);
		const [, token, key] = header.match(/^vapid t=([^,]+), k=(.+)$/)!;
		expect(key).toBe(vapid.publicKey);
		const [h, c, s] = token!.split(".");
		expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" });
		const claims = JSON.parse(Buffer.from(c!, "base64url").toString());
		expect(claims).toEqual({ aud: "https://web.push.apple.com", exp: now / 1000 + 12 * 3600, sub: VAPID_SUBJECT });
		expect(VAPID_SUBJECT).toMatch(/^mailto:\S+@\S+$/);
		const pub = await crypto.subtle.importKey("raw", unb64(vapid.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
		expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64(s!), text(`${h}.${c}`))).toBe(true);
		// Reused within its first half-life, signed again after.
		expect(await vapid.authorization("https://web.push.apple.com", now + 60_000)).toBe(header);
		expect(await vapid.authorization("https://web.push.apple.com", now + 7 * 3600_000)).not.toBe(header);
	});

	test("sending: encrypted body and headers; a gone subscription and other failures say so", async () => {
		const vapid = await loadVapid(join(dir(), "remote-push.json"));
		const { pair, auth, subscription } = await browser();
		const sent: { url: string; init: RequestInit }[] = [];
		const answer = (status: number, body = "") =>
			(async (url: string, init: RequestInit) => (sent.push({ url, init }), new Response(body, { status }))) as unknown as typeof fetch;
		expect(await sendPush(vapid, subscription, { title: "Hi" }, { ttl: 90.4, fetch: answer(201) })).toEqual({ ok: true });
		const { url, init } = sent[0]!;
		const headers = init.headers as Record<string, string>;
		expect(url).toBe(subscription.endpoint);
		expect(headers).toMatchObject({ "content-encoding": "aes128gcm", ttl: "90", urgency: "high" });
		expect(headers.authorization).toStartWith("vapid t=");
		expect((await decrypt(init.body as Uint8Array, pair.privateKey, unb64(subscription.keys.p256dh), auth)).text).toBe('{"title":"Hi"}');
		expect(await sendPush(vapid, subscription, {}, { ttl: 1, fetch: answer(410) })).toMatchObject({ ok: false, gone: true });
		expect(await sendPush(vapid, subscription, {}, { ttl: 1, fetch: answer(403, '{"reason":"BadJwtToken"}') })).toEqual({ ok: false, gone: false, error: "The push service answered 403 (BadJwtToken)" });
		const offline = (async () => {
			throw new Error("offline");
		}) as unknown as typeof fetch;
		expect(await sendPush(vapid, subscription, {}, { ttl: 1, fetch: offline })).toEqual({ ok: false, gone: false, error: "offline" });
	});
});

const approval = (id: string, extra: Partial<ViewApproval> = {}): ViewApproval => ({ id, client: "Claude Code", mode: "interactive", what: "Desk › Tasks", at: 0, expires: 120_000, ...extra });
const step = (label: string, targets = 1) => ({ kind: "run" as const, screen: "Tasks", label, effect: "write" as const, targets: Array.from({ length: targets }, (_, i) => ({ id: String(i), title: `Row ${i}` })) });
const change = (...steps: ReturnType<typeof step>[]) => ({ plugin: "ontrack", pluginName: "OnTrack", steps, effect: "write" as const, grantable: true }) as never;

describe("approval notices", () => {
	test("say who asks and for what", () => {
		expect(approvalNotice(approval("v"))).toEqual({ title: "Claude Code wants to change your view", body: "Desk › Tasks" });
		expect(approvalNotice(approval("c", { change: change(step("Add item")) }))).toEqual({ title: "Claude Code asks to change OnTrack", body: "Add item" });
		expect(approvalNotice(approval("c", { change: change(step("Done", 3)) })).body).toBe("Done · 3 rows");
		expect(approvalNotice(approval("c", { change: change(step("Add item"), step("Done")) })).body).toBe("2 changes: Add item, Done");
		expect(approvalNotice(approval("c", { change: change(...Array.from({ length: 20 }, (_, i) => step(`A rather long action label ${i}`))) })).body).toHaveLength(160);
	});

	function notifier(settings: ApprovalNotify, targets: NotifyTarget[], answer: (t: NotifyTarget) => PushResult = () => ({ ok: true })) {
		const macs: { title: string; body: string; silent: boolean }[] = [];
		const pushes: { id: string; notice: PushNotice; ttl: number }[] = [];
		const gone: string[] = [];
		let changed = 0;
		let chime = true;
		const n = new ApprovalNotifier({
			settings: () => settings,
			mac: (notice) => macs.push(notice),
			chime: () => chime,
			targets: () => targets,
			push: async (t, notice, ttl) => (pushes.push({ id: t.id, notice, ttl }), answer(t)),
			gone: (id) => gone.push(id),
			changed: () => changed++,
			now: () => 30_000,
		});
		return { n, macs, pushes, gone, changed: () => changed, chimeOff: () => (chime = false) };
	}
	const target = (id: string, showing = false): NotifyTarget => ({ id, name: id, showing, push: { endpoint: "https://web.push.apple.com/x", keys: { p256dh: "", auth: "" } } });
	const settle = () => new Promise((r) => setTimeout(r, 0));

	test("off: nothing is sent", async () => {
		const t = notifier({ mac: false, devices: false }, [target("phone")]);
		t.n.update({ approvals: [approval("a")] });
		await settle();
		expect(t.macs).toEqual([]);
		expect(t.pushes).toEqual([]);
	});

	test("each new approval notifies once: the Mac (silent while it chimes), and devices not showing ToolBelt", async () => {
		const t = notifier({ mac: true, devices: true }, [target("phone"), target("tablet", true)]);
		t.n.update({ approvals: [approval("a")] });
		t.n.update({ approvals: [approval("a")] });
		await settle();
		expect(t.macs).toEqual([{ title: "Claude Code wants to change your view", body: "Desk › Tasks", silent: true }]);
		expect(t.pushes).toEqual([{ id: "phone", ttl: 90, notice: { title: "Claude Code wants to change your view", body: "Desk › Tasks", tag: "a", url: "./" } }]);
		t.chimeOff();
		t.n.update({ approvals: [approval("a"), approval("b")] });
		await settle();
		expect(t.macs.map((m) => m.silent)).toEqual([true, false]);
		expect(t.pushes.map((p) => p.notice.tag)).toEqual(["a", "b"]);
		// An answered approval is forgotten; a new one with another id notifies.
		t.n.update({ approvals: [] });
		t.n.update({ approvals: [approval("c")] });
		await settle();
		expect(t.pushes.map((p) => p.notice.tag)).toEqual(["a", "b", "c"]);
	});

	test("a delivery error shows until a delivery works; a gone subscription is forgotten", async () => {
		let result: PushResult = { ok: false, gone: false, error: "The push service answered 403 (BadJwtToken)" };
		const t = notifier({ mac: false, devices: true }, [target("phone")], () => result);
		t.n.update({ approvals: [approval("a")] });
		await settle();
		expect(t.n.devices([{ id: "phone", name: "iphone" }])).toEqual([{ id: "phone", name: "iphone", error: "The push service answered 403 (BadJwtToken)" }]);
		expect(t.changed()).toBe(1);
		result = { ok: true };
		t.n.update({ approvals: [approval("a"), approval("b")] });
		await settle();
		expect(t.n.error("phone")).toBeNull();
		expect(t.changed()).toBe(2);
		result = { ok: false, gone: true, error: "410" };
		t.n.update({ approvals: [approval("c")] });
		await settle();
		expect(t.gone).toEqual(["phone"]);
		expect(t.n.error("phone")).toBeNull();
	});
});
