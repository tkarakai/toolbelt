// Notifications as an agent asks for approval (docs/agent-interface.md, "Approvals"): a macOS
// notification on the Mac and a push notification on each paired device that turned them on
// (src/bun/web-push.ts). Both are off by default (Settings → Agent Access → Notifications). The
// chime covers screens showing ToolBelt; these reach the person when none is in front of them.
import type { AgentsState, ApprovalNotify, NotifyDevice, ViewApproval } from "../shared/agents";
import type { ToolbeltRPC } from "../shared/rpc";
import type { PushResult, PushSubscriptionData, Vapid } from "./web-push";

/** What a notification says: who asks, and what for. */
export function approvalNotice(approval: ViewApproval): { title: string; body: string } {
	const change = approval.change;
	if (!change) return { title: `${approval.client} wants to change your view`, body: `To show ${approval.what}` };
	const labels = change.steps.map((s) => s.label);
	const first = change.steps[0];
	const rows = first && first.targets.length > 1 ? ` · ${first.targets.length} rows` : "";
	const body = labels.length > 1 ? `${labels.length} changes: ${labels.join(", ")}` : `${labels[0] ?? "A change"}${rows}`;
	return { title: `${approval.client} asks to change ${change.pluginName}`, body: body.length > 160 ? `${body.slice(0, 159)}…` : body };
}

/** A paired device that turned push notifications on; `showing`: it has ToolBelt in front now. */
export type NotifyTarget = { id: string; name: string; push: PushSubscriptionData; showing: boolean };

/** What the push's payload carries to the service worker (src/ui/public/sw.js). */
export type PushNotice = { title: string; body: string; tag: string; url: string };

export type ApprovalNotifierOptions = {
	settings(): ApprovalNotify;
	/** Shows a macOS notification; `silent` when the Mac's chime plays anyway. */
	mac(notice: { title: string; body: string; silent: boolean }): void;
	/** Whether the Mac's chime sounds for approvals. */
	chime(): boolean;
	/** Devices with push turned on; empty while remote access is off. */
	targets(): NotifyTarget[];
	push(target: NotifyTarget, notice: PushNotice, ttl: number): Promise<PushResult>;
	/** The device's subscription ended at the push service: forget it. */
	gone(id: string): void;
	/** A device's delivery errors changed (Settings shows them). */
	changed(): void;
	now?(): number;
};

export class ApprovalNotifier {
	/** Approvals already notified, so each notifies once. */
	private seen = new Set<string>();
	private errors = new Map<string, string>();

	constructor(private readonly o: ApprovalNotifierOptions) {}

	/** Each agents state: notifies the approvals that are new since the last one. */
	update(state: Pick<AgentsState, "approvals">) {
		const pending = new Set(state.approvals.map((a) => a.id));
		for (const id of this.seen) if (!pending.has(id)) this.seen.delete(id);
		const fresh = state.approvals.filter((a) => !this.seen.has(a.id));
		for (const a of fresh) this.seen.add(a.id);
		const settings = this.o.settings();
		for (const approval of fresh) {
			const notice = approvalNotice(approval);
			// macOS itself keeps a notification from the app in front to itself.
			if (settings.mac) this.o.mac({ ...notice, silent: this.o.chime() });
			if (settings.devices) void this.toDevices(approval, notice);
		}
	}

	/** Each device's last delivery error, for Settings. */
	error(id: string): string | null {
		return this.errors.get(id) ?? null;
	}

	/** The devices Settings lists as notified, each with its last delivery error. */
	devices(targets: { id: string; name: string }[]): NotifyDevice[] {
		return targets.map((t) => ({ id: t.id, name: t.name, error: this.error(t.id) }));
	}

	private async toDevices(approval: ViewApproval, notice: { title: string; body: string }) {
		const now = this.o.now?.() ?? Date.now();
		// Delivered later than the agent waits, it would announce nothing.
		const ttl = Math.max(0, Math.floor((approval.expires - now) / 1000));
		const payload: PushNotice = { ...notice, tag: approval.id, url: "./" };
		// A device showing ToolBelt chimes already; a push there would only repeat it.
		const targets = this.o.targets().filter((t) => !t.showing);
		const results = await Promise.all(targets.map(async (t) => [t, await this.o.push(t, payload, ttl)] as const));
		let changed = false;
		for (const [target, result] of results) {
			const before = this.errors.get(target.id) ?? null;
			if (result.ok) this.errors.delete(target.id);
			else if (result.gone) {
				this.errors.delete(target.id);
				this.o.gone(target.id);
				changed = true;
			} else this.errors.set(target.id, result.error);
			if ((this.errors.get(target.id) ?? null) !== before) changed = true;
		}
		if (changed) this.o.changed();
	}
}

type PushParams = ToolbeltRPC["bun"]["requests"]["push"]["params"];

/**
 * A paired device's `push` request: the Mac's key, and keeping or forgetting where its push
 * notifications go. `device` is the connection's paired device (none: the Mac's own views).
 */
export async function pushRequest(
	o: { vapid: Promise<Vapid>; registry: { setPush(id: string, subscription: unknown): boolean; pushTargets(): { id: string }[] }; changed(): void },
	device: string | null | undefined,
	params: PushParams,
): Promise<{ key: string; subscribed: boolean }> {
	if (!device) throw new Error("Only paired devices get push notifications");
	const { publicKey } = await o.vapid;
	if (params.operation === "subscribe" || params.operation === "unsubscribe") {
		if (!o.registry.setPush(device, params.operation === "subscribe" ? params.subscription : null)) throw new Error("This device isn’t paired");
		o.changed();
	}
	return { key: publicKey, subscribed: o.registry.pushTargets().some((t) => t.id === device) };
}
