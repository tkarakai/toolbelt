// This paired device's push notifications (docs/remote-access.md, "Push notifications"): turning
// them on asks the browser for permission and a push subscription with the Mac's key and hands it
// to the Mac; every connection hands it over again, so a renewed subscription or a new Mac key
// catches up. The service worker (public/sw.js) shows what arrives.
import { remoteClient } from "./device";
import { rpc } from "./store";

/**
 * What this device can do: `install` (iOS and iPadOS offer push only to the Home Screen app),
 * `unsupported`, `denied` (blocked in the browser's or the system's settings), or ready to ask.
 */
export type PushSupport = "ready" | "install" | "unsupported" | "denied";

const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function pushSupport(): PushSupport {
	if (!remoteClient || !isSecureContext || !("serviceWorker" in navigator)) return "unsupported";
	if (!("PushManager" in window) || typeof Notification === "undefined") return ios() && !standalone() ? "install" : "unsupported";
	return Notification.permission === "denied" ? "denied" : "ready";
}

const keyBytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
/** Whether a subscription was made with this key; a browser that doesn't say counts as yes. */
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !a || (a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]));

/** The service worker's push subscription for the Mac's key, made if `create`; null without one. */
async function subscription(key: string, create: boolean) {
	const registration = await navigator.serviceWorker.ready;
	const wanted = keyBytes(key);
	let current = await registration.pushManager.getSubscription();
	// Subscribed with a key the Mac no longer has: its pushes would be refused.
	if (current && !sameKey(current.options?.applicationServerKey, wanted)) {
		await current.unsubscribe().catch(() => {});
		current = null;
		create = true;
	}
	return current ?? (create ? registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted }) : null);
}

/** Turns push notifications on for this device. Call it from a tap: browsers ask only then. */
export async function enablePush(): Promise<void> {
	// Asked first, before anything awaits, so the tap still counts.
	const permission = await Notification.requestPermission();
	if (permission !== "granted")
		throw new Error(permission === "denied" ? "Notifications are blocked for ToolBelt on this device. Allow them in its settings, then try again." : "Notifications weren’t allowed.");
	const { key } = await rpc.request.push({ operation: "key" });
	const sub = await subscription(key, true);
	if (!sub) throw new Error("This browser didn’t give a push subscription.");
	await rpc.request.push({ operation: "subscribe", subscription: sub.toJSON() });
}

/** Turns push notifications off for this device. */
export async function disablePush(): Promise<void> {
	await rpc.request.push({ operation: "unsubscribe" });
	const registration = await navigator.serviceWorker.getRegistration();
	await (await registration?.pushManager.getSubscription())?.unsubscribe().catch(() => {});
}

/** On each connection: hands the Mac this device's subscription again, if it has one. */
export async function syncPush() {
	if (pushSupport() !== "ready" || Notification.permission !== "granted") return;
	try {
		const registration = await navigator.serviceWorker.getRegistration();
		if (!(await registration?.pushManager.getSubscription())) return;
		const { key } = await rpc.request.push({ operation: "key" });
		const sub = await subscription(key, false);
		if (sub) await rpc.request.push({ operation: "subscribe", subscription: sub.toJSON() });
	} catch (error) {
		console.warn("push:", error);
	}
}

/** Takes away notifications of approvals already answered (on any screen) or ended. */
export function closeAnsweredNotifications(pending: string[]) {
	if (!remoteClient || !("serviceWorker" in navigator)) return;
	const open = new Set(pending);
	void navigator.serviceWorker
		.getRegistration()
		.then((r) => r?.getNotifications())
		.then((list) => list?.forEach((n) => n.tag && !open.has(n.tag) && n.close()))
		.catch(() => {});
}
