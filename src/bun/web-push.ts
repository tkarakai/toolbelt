// Web Push for paired devices (docs/remote-access.md, "Push notifications"): the Mac's VAPID key
// (RFC 8292), payload encryption (RFC 8291, aes128gcm) and delivery to the device's push service.
// The browser's push service (Apple's for an iPhone's Home Screen app) only relays the encrypted
// payload; it can't read it. Nothing here needs a server of ToolBelt's own.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** What a browser's `PushSubscription.toJSON()` gives, checked. */
export type PushSubscriptionData = { endpoint: string; keys: { p256dh: string; auth: string } };

type Bytes = Uint8Array<ArrayBuffer>;
const b64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");
const unb64 = (text: string): Bytes => new Uint8Array(Buffer.from(text, "base64url"));
const utf8 = (text: string): Bytes => new TextEncoder().encode(text);
const concat = (...parts: Uint8Array[]): Bytes => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) out.set(p, (at += p.length) - p.length);
	return out;
};

/**
 * Push services ToolBelt delivers to: Apple's (Safari, iOS and iPadOS Home Screen apps), Google's
 * (Chrome, Edge on Android), Mozilla's and Microsoft's. A paired device can't make the Mac post
 * anywhere else.
 */
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

/** A subscription a device sent, or null when it isn't one ToolBelt can deliver to. */
export function pushSubscription(raw: unknown): PushSubscriptionData | null {
	if (!raw || typeof raw !== "object") return null;
	const { endpoint, keys } = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
	if (typeof endpoint !== "string" || endpoint.length > 2048 || !keys || typeof keys !== "object") return null;
	let url: URL;
	try {
		url = new URL(endpoint);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" || url.username || url.password || url.port || !PUSH_HOSTS.some((h) => h.test(url.hostname))) return null;
	const { p256dh, auth } = keys;
	if (typeof p256dh !== "string" || typeof auth !== "string" || !/^[\w-]+=*$/.test(p256dh) || !/^[\w-]+=*$/.test(auth)) return null;
	const key = unb64(p256dh);
	if (key.length !== 65 || key[0] !== 4 || unb64(auth).length !== 16) return null;
	return { endpoint, keys: { p256dh, auth } };
}

// ── VAPID ────────────────────────────────────────────────────────────────

/**
 * RFC 8292 asks for a contact URI. Apple refuses a JWT without a `mailto:` or `https:` subject;
 * a reserved domain keeps the person's identity out of the push service's records.
 */
export const VAPID_SUBJECT = "mailto:toolbelt@example.com";
/** How long a signed token lasts; push services refuse more than 24 hours. */
const JWT_SECONDS = 12 * 60 * 60;

export type Vapid = {
	/** The public key, uncompressed and base64url: the browser's `applicationServerKey`. */
	publicKey: string;
	/** The `Authorization` header for a push service's origin. */
	authorization(audience: string, now?: number): Promise<string>;
};

/**
 * The Mac's VAPID key, made once and kept in an owner-only file. A device subscribed with a key
 * the Mac no longer has subscribes again when it next connects.
 */
export async function loadVapid(file: string): Promise<Vapid> {
	let jwk: JsonWebKey | null = null;
	try {
		const saved = JSON.parse(readFileSync(file, "utf8")) as { privateKey?: JsonWebKey };
		if (saved.privateKey?.kty === "EC" && saved.privateKey.crv === "P-256" && saved.privateKey.d) jwk = saved.privateKey;
	} catch {}
	if (!jwk) {
		const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
		jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
		mkdirSync(dirname(file), { recursive: true });
		const temporary = `${file}.${process.pid}.tmp`;
		writeFileSync(temporary, JSON.stringify({ version: 1, privateKey: jwk }, null, 2), { mode: 0o600 });
		chmodSync(temporary, 0o600);
		renameSync(temporary, file);
	}
	const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
	const publicKey = b64(concat(new Uint8Array([4]), unb64(jwk.x!), unb64(jwk.y!)));
	const tokens = new Map<string, { value: string; until: number }>();
	return {
		publicKey,
		async authorization(audience, now = Date.now()) {
			// A token is reused for half its life, then signed again.
			const cached = tokens.get(audience);
			if (cached && cached.until > now) return cached.value;
			const exp = Math.floor(now / 1000) + JWT_SECONDS;
			const unsigned = `${b64(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })))}.${b64(utf8(JSON.stringify({ aud: audience, exp, sub: VAPID_SUBJECT })))}`;
			const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(unsigned));
			const value = `vapid t=${unsigned}.${b64(signature)}, k=${publicKey}`;
			tokens.set(audience, { value, until: now + (JWT_SECONDS * 1000) / 2 });
			return value;
		},
	};
}

// ── encryption (RFC 8291) ───────────────────────────────────────────────

/** A push message's record size: the whole body is one record. */
const RECORD_SIZE = 4096;
/** The most plaintext one record holds (record size minus the delimiter and the GCM tag), minus the header's room. */
export const MAX_PAYLOAD = 3993;

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number) {
	const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
	return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/**
 * Encrypts `plaintext` for a subscription: the body of the push message (`Content-Encoding:
 * aes128gcm`). `local` and `salt` are for tests; each message otherwise gets fresh ones.
 */
export async function encryptPush(subscription: PushSubscriptionData, plaintext: Bytes, local?: CryptoKeyPair, salt: Bytes = crypto.getRandomValues(new Uint8Array(16))) {
	if (plaintext.length > MAX_PAYLOAD) throw new Error("Push payload too large");
	const uaPublic = unb64(subscription.keys.p256dh);
	const authSecret = unb64(subscription.keys.auth);
	const pair = local ?? ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
	const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
	const peer = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
	const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, pair.privateKey, 256));
	const ikm = await hkdf(authSecret, shared, concat(utf8("WebPush: info\0"), uaPublic, asPublic), 32);
	const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
	const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
	const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
	// One record, the last: the plaintext and the 0x02 delimiter, no padding.
	const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
	const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
	header.set(salt, 0);
	new DataView(header.buffer).setUint32(16, RECORD_SIZE);
	header[20] = asPublic.length;
	header.set(asPublic, 21);
	return concat(header, sealed);
}

// ── delivery ─────────────────────────────────────────────────────────────

/** What a push service answered: `gone` means the subscription ended (forget it). */
export type PushResult = { ok: true } | { ok: false; gone: boolean; error: string };

export async function sendPush(
	vapid: Vapid,
	subscription: PushSubscriptionData,
	payload: unknown,
	options: { ttl: number; fetch?: typeof fetch } = { ttl: 60 },
): Promise<PushResult> {
	try {
		const body = await encryptPush(subscription, utf8(JSON.stringify(payload)));
		const response = await (options.fetch ?? fetch)(subscription.endpoint, {
			method: "POST",
			headers: {
				authorization: await vapid.authorization(new URL(subscription.endpoint).origin),
				"content-encoding": "aes128gcm",
				"content-type": "application/octet-stream",
				ttl: String(Math.max(0, Math.round(options.ttl))),
				urgency: "high",
			},
			body,
			signal: AbortSignal.timeout(15_000),
		});
		if (response.ok) return { ok: true };
		const detail = (await response.text().catch(() => "")).slice(0, 200).trim();
		const reason = detail.match(/"reason"\s*:\s*"([^"]+)"/)?.[1] ?? detail;
		return { ok: false, gone: response.status === 404 || response.status === 410, error: `The push service answered ${response.status}${reason ? ` (${reason})` : ""}` };
	} catch (error) {
		return { ok: false, gone: false, error: error instanceof Error ? error.message : String(error) };
	}
}
