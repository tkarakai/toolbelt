// Which agents state should chime (docs/agent-interface.md, Approvals): one whose oldest approval,
// the one every screen shows, is new since the last state. The app sends `chime` to every
// connected screen once per approval: each paired device, and on the Mac the window if it is open,
// else the menu bar popover's view, so the Mac sounds once whether or not the window is open.
// A screen that opens just then (a window opened for the approval) may miss the message: it plays
// the chime itself (`ViewApprovalDialog`), and the approval's id keeps it to once.
import type { AgentsState, ChimeSound } from "../shared/agents";

/** A tracker: given each agents state in turn, what to play now (the sound, for which approval), or null. */
export function approvalChimes() {
	let front: string | undefined;
	return (state: AgentsState): { id: string; sound: ChimeSound } | null => {
		const id = state.approvals[0]?.id;
		const fresh = id !== undefined && id !== front;
		front = id;
		return fresh && state.chime.enabled ? { id, sound: state.chime.sound } : null;
	};
}
