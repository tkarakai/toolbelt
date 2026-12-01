import { useEffect, useState } from "react";

const HOUR = 3_600_000;

export function elapsedTime(ms: number) {
  if (ms < 60000) return "just now";
  const minutes = Math.floor(ms / 60000);
  const count = minutes >= 1440 ? Math.floor(minutes / 1440) : minutes >= 60 ? Math.floor(minutes / 60) : minutes;
  const unit = minutes >= 1440 ? "day" : minutes >= 60 ? "hour" : "minute";
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/** "2m ago", "3h ago", "Yesterday 14:05", "12 Nov 09:30". */
export function relative(at: number, now: number) {
	const s = Math.max(0, Math.round((now - at) / 1000));
	if (s < 45) return "Just now";
	if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
	if (s < 6 * 3600) return `${Math.floor(s / 3600)}h ago`;
	const d = new Date(at);
	const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	const today = new Date(now);
	const yesterday = new Date(now - 24 * HOUR);
	if (d.toDateString() === today.toDateString()) return `Today ${time}`;
	if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`;
	return `${d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) })} ${time}`;
}

export function useNow(ms: number) {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const t = setInterval(() => setNow(Date.now()), ms);
		return () => clearInterval(t);
	}, [ms]);
	return now;
}

