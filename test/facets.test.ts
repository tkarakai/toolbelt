import { beforeEach, describe, expect, test } from "bun:test";
import { DEFAULT_PREFERENCES, setLocalPreferences } from "../src/shared/formats";
import {
  FACET_LIMITS,
  facetsProblem,
  isFacets,
  isLinkPolicy,
  linkMemoryProblem,
  linkPolicyProblem,
  reconcile,
  RECORD_STATUSES,
  recordDateOn,
  type ItemOutcome,
  type LinkedItem,
  type LinkMemory,
  type LinkPolicy,
  type ReconcileContext,
  type RecordFacets,
  type RecordStatus,
} from "../src/sdk";

const ctx: ReconcileContext = { title: "Rent, Jan 2027", source: "World" };

/** A consumer's link: its item, its memory, and what the last reconcile said. */
type Link = { item: LinkedItem; memory: LinkMemory; notes: string[]; reasons: string[] };
const link = (item: LinkedItem = { outcome: "open" }): Link => ({ item, memory: {}, notes: [], reasons: [] });

/** Reconcile and apply the result as a consumer would; returns the result too. */
// Reason lines' dates follow `localPreferences()` when no `prefs` are given: start from US English.
beforeEach(() => setLocalPreferences(null));

function step(l: Link, facets: RecordFacets, policy: LinkPolicy, context: ReconcileContext = ctx) {
  const r = reconcile(facets, policy, l.memory, l.item, context);
  if (r.outcome) l.item = { ...l.item, outcome: r.outcome.to, manual: { ...l.item.manual, outcome: false } };
  if (r.due) l.item = { ...l.item, due: r.due.to, manual: { ...l.item.manual, due: false } };
  l.memory = r.memory;
  l.notes = r.notes;
  l.reasons = [r.outcome?.reason, r.due?.reason].filter((x): x is string => !!x);
  return r;
}
/** The person (or an agent) changes the item by hand. */
const byHand = (l: Link, change: Partial<Pick<LinkedItem, "outcome" | "due">>) => {
  l.item = { ...l.item, ...change };
};
const status = (state: RecordStatus, reason?: string): RecordFacets => ({ status: { state, ...(reason && { reason }) } });
const ALL: LinkPolicy = { outcomes: ["succeeded", "failed", "canceled"] };

describe("facetsProblem", () => {
  const full: RecordFacets = {
    summary: "Paid on 3 Jan",
    status: { state: "succeeded", reason: "Paid by transfer", since: "2027-01-03T09:30" },
    phase: { state: "active", starts: "2026-01-01", ends: "2027-12-31" },
    dates: [
      { id: "due", label: "Due", date: "2027-01-05", kind: "due" },
      { id: "birthday", label: "Birthday", date: "1985-02-28", kind: "birthday", repeats: { freq: "yearly", interval: 1 } },
    ],
    conditions: [{ id: "service-due", label: "Service due", on: "unknown", reason: "No odometer reading", since: "2027-01-01" }],
    progress: { value: 48000, target: 60000, unit: "mi", text: "48,000 of 60,000 mi" },
    existence: "active",
  };

  test("valid facets, an empty record and properties it doesn't know", () => {
    expect(facetsProblem(full)).toBeUndefined();
    expect(facetsProblem({})).toBeUndefined();
    expect(isFacets({ ...full, mood: "cheerful", status: { state: "open", extra: 1 } })).toBe(true);
  });

  test("each facet's problems, as a path and a reason", () => {
    const bad = (facets: unknown) => facetsProblem(facets);
    expect(bad(null)).toBe("facets are an object");
    expect(bad([])).toBe("facets are an object");
    expect(bad({ summary: "" })).toStartWith("summary:");
    expect(bad({ summary: "x".repeat(FACET_LIMITS.summary + 1) })).toStartWith("summary:");
    expect(bad({ status: "open" })).toStartWith("status:");
    expect(bad({ status: { state: "overdue" } })).toStartWith("status.state: one of open, succeeded, failed, canceled");
    expect(bad({ status: { state: "open", reason: "x".repeat(FACET_LIMITS.reason + 1) } })).toStartWith("status.reason:");
    expect(bad({ status: { state: "open", since: "2027-13-01" } })).toStartWith("status.since:");
    expect(bad({ phase: { state: "over" } })).toStartWith("phase.state:");
    expect(bad({ phase: { state: "active", starts: "2027-02-30" } })).toStartWith("phase.starts:");
    expect(bad({ phase: { state: "active", starts: "2027-02-01", ends: "2027-01-01" } })).toBe("phase.ends: on or after starts");
    expect(bad({ dates: {} })).toStartWith("dates: a list");
    expect(bad({ dates: [{ id: "Due", label: "Due", date: "2027-01-05", kind: "due" }] })).toStartWith("dates[0].id:");
    expect(bad({ dates: [{ id: "due", label: " ", date: "2027-01-05", kind: "due" }] })).toStartWith("dates[0].label:");
    expect(bad({ dates: [{ id: "due", label: "Due", date: "5 Jan", kind: "due" }] })).toStartWith("dates[0].date:");
    expect(bad({ dates: [{ id: "due", label: "Due", date: "2027-01-05", kind: "soon" }] })).toStartWith("dates[0].kind: one of due, deadline");
    expect(bad({ dates: [{ id: "b", label: "B", date: "2027-01-05", kind: "birthday", repeats: { freq: "yearly" } }] })).toStartWith("dates[0].repeats: interval");
    expect(bad({ dates: [full.dates![0], full.dates![0]] })).toBe('dates[1].id: "due" twice');
    expect(bad({ conditions: [{ id: "low", label: "Low", on: "yes" }] })).toStartWith("conditions[0].on:");
    expect(bad({ conditions: [{ id: "low", label: "Low", on: true, since: "yesterday" }] })).toStartWith("conditions[0].since:");
    expect(bad({ progress: { value: Number.NaN, target: 1 } })).toStartWith("progress.value:");
    expect(bad({ progress: { value: 1, target: Infinity } })).toStartWith("progress.target:");
    expect(bad({ progress: { value: 1, target: 2, unit: "x".repeat(FACET_LIMITS.unit + 1) } })).toStartWith("progress.unit:");
    expect(bad({ existence: "gone" })).toStartWith("existence:");
  });

  test("list sizes and id lengths are limited", () => {
    const dates = Array.from({ length: FACET_LIMITS.dates + 1 }, (_, i) => ({ id: `d${i}`, label: "D", date: "2027-01-01", kind: "other" }));
    expect(facetsProblem({ dates })).toStartWith(`dates: a list of at most ${FACET_LIMITS.dates}`);
    expect(facetsProblem({ dates: dates.slice(0, FACET_LIMITS.dates) })).toBeUndefined();
    const conditions = Array.from({ length: FACET_LIMITS.conditions + 1 }, (_, i) => ({ id: `c${i}`, label: "C", on: true }));
    expect(facetsProblem({ conditions })).toStartWith("conditions: a list");
    expect(facetsProblem({ conditions: [{ id: "a".repeat(FACET_LIMITS.id + 1), label: "C", on: true }] })).toStartWith("conditions[0].id:");
  });
});

describe("linkPolicyProblem and linkMemoryProblem", () => {
  test("valid policies", () => {
    expect(linkPolicyProblem({})).toBeUndefined();
    expect(isLinkPolicy({ outcomes: ["succeeded"], cancelWhen: ["archived", "deleted", "ended"], due: { date: "due", daysBefore: 7 }, condition: "service-due", mirror: true })).toBe(true);
  });
  test("refusals", () => {
    expect(linkPolicyProblem(null)).toBe("a link policy is an object");
    expect(linkPolicyProblem({ reopen: true })).toBe("reopen: not part of a link policy");
    expect(linkPolicyProblem({ outcomes: ["open"] })).toStartWith("outcomes:");
    expect(linkPolicyProblem({ outcomes: ["failed", "failed"] })).toStartWith("outcomes:");
    expect(linkPolicyProblem({ cancelWhen: ["sold"] })).toStartWith("cancelWhen:");
    expect(linkPolicyProblem({ due: "due" })).toStartWith("due:");
    expect(linkPolicyProblem({ due: { date: "Due" } })).toStartWith("due.date:");
    expect(linkPolicyProblem({ due: { date: "due", daysBefore: -1 } })).toStartWith("due.daysBefore:");
    expect(linkPolicyProblem({ due: { date: "due", daysBefore: 1.5 } })).toStartWith("due.daysBefore:");
    expect(linkPolicyProblem({ due: { date: "due", daysBefore: FACET_LIMITS.daysBefore + 1 } })).toStartWith("due.daysBefore:");
    expect(linkPolicyProblem({ condition: "" })).toStartWith("condition:");
    expect(linkPolicyProblem({ mirror: "yes" })).toStartWith("mirror:");
  });
  test("memories", () => {
    expect(linkMemoryProblem({})).toBeUndefined();
    expect(linkMemoryProblem({ wanted: "open", applied: "succeeded", cause: "status", dueRule: "due-0", due: "2027-01-05", deadline: "2027-01-05" })).toBeUndefined();
    expect(linkMemoryProblem({ applied: "succeeded" })).toBe("applied, cause: both or neither");
    expect(linkMemoryProblem({ applied: "open", cause: "status" })).toStartWith("applied:");
    expect(linkMemoryProblem({ due: "soon" })).toStartWith("due:");
    expect(linkMemoryProblem({ last: 1 })).toBe("last: not part of a link memory");
  });
  test("reconcile refuses invalid arguments", () => {
    expect(() => reconcile({ status: { state: "late" } } as never, {}, {}, { outcome: "open" })).toThrow(TypeError);
    expect(() => reconcile({}, { mirror: 1 } as never, {}, { outcome: "open" })).toThrow("reconcile: mirror");
    expect(() => reconcile({}, {}, { applied: "failed" } as never, { outcome: "open" })).toThrow("reconcile: applied");
    expect(() => reconcile({}, {}, {}, { outcome: "done" } as never)).toThrow("reconcile: item.outcome");
    expect(() => reconcile({}, {}, {}, { outcome: "open" }, { today: "today" })).toThrow("reconcile: context.today");
  });
});

describe("recordDateOn", () => {
  const birthday = { id: "birthday", label: "Birthday", date: "1985-03-12", kind: "birthday" as const, repeats: { freq: "yearly" as const, interval: 1 } };
  test("a date that repeats falls on its next occurrence, today included", () => {
    expect(recordDateOn(birthday, "2027-03-01")).toBe("2027-03-12");
    expect(recordDateOn(birthday, "2027-03-12")).toBe("2027-03-12");
    expect(recordDateOn(birthday, "2027-03-13")).toBe("2028-03-12");
    expect(recordDateOn(birthday)).toBe("1985-03-12");
  });
  test("Feb 29 falls on Feb 28 in other years; a date that doesn't repeat is itself", () => {
    expect(recordDateOn({ ...birthday, date: "2000-02-29" }, "2027-01-01")).toBe("2027-02-28");
    expect(recordDateOn({ ...birthday, date: "2000-02-29" }, "2027-12-01")).toBe("2028-02-29");
    expect(recordDateOn({ id: "expires", label: "Expires", date: "2031-06-30", kind: "expires" }, "2027-01-01")).toBe("2031-06-30");
  });
});

describe("reconcile: status, any to any", () => {
  // From each status to each other, with the item open at link time: where the item ends up.
  for (const mirror of [true, false]) {
    for (const from of RECORD_STATUSES) {
      for (const to of RECORD_STATUSES) {
        test(`${mirror ? "mirror" : "no mirror"}: ${from} → ${to}`, () => {
          const policy = { ...ALL, mirror };
          const l = link();
          step(l, status(from), policy);
          expect(l.item.outcome).toBe(from);
          step(l, status(to), policy);
          const expected: ItemOutcome = to !== "open" ? to : mirror ? "open" : from;
          expect(l.item.outcome).toBe(expected);
          if (to === "open" && from !== "open" && !mirror) expect(l.notes).toEqual(["Not reopened: Rent, Jan 2027 is open again (World); this link doesn't reopen what it closed"]);
          else expect(l.notes).toEqual([]);
          // Idempotent: the same facets again change nothing.
          const again = reconcile(status(to), policy, l.memory, l.item, ctx);
          expect(again).toEqual({ notes: [], memory: l.memory });
        });
      }
    }
  }

  test("reason lines say what happened, where, and why when the provider says", () => {
    const l = link();
    step(l, status("succeeded"), { ...ALL, mirror: true });
    expect(l.reasons).toEqual(["Settled: Rent, Jan 2027 is done (World)"]);
    step(l, status("open", "the event that completed it was deleted"), { ...ALL, mirror: true }, { title: "Car service", source: "World" });
    expect(l.reasons).toEqual(["Reopened: Car service is open again (World: the event that completed it was deleted)"]);
    step(l, status("failed", "written off"), ALL);
    expect(l.reasons).toEqual(["Failed: Rent, Jan 2027 didn't happen (World: written off)"]);
    step(l, status("canceled"), ALL, {});
    expect(l.reasons).toEqual(["Canceled: The linked record was canceled"]);
  });

  test("a late payment after a write-off corrects what the policy set", () => {
    const l = link();
    step(l, status("failed"), ALL);
    const r = step(l, status("succeeded", "late payment arrived"), ALL);
    expect(r.outcome).toEqual({ to: "succeeded", rule: "status", reason: "Settled: Rent, Jan 2027 is done (World: late payment arrived)" });
    expect(l.memory).toMatchObject({ applied: "succeeded", cause: "status", wanted: "succeeded" });
  });

  test("statuses the policy doesn't follow leave the item, and say so when it had closed it", () => {
    const policy: LinkPolicy = { outcomes: ["succeeded"], mirror: true };
    const l = link();
    expect(step(l, status("failed"), policy).outcome).toBeUndefined();
    step(l, status("succeeded"), policy);
    expect(l.item.outcome).toBe("succeeded");
    const r = step(l, status("canceled"), policy);
    expect(r.outcome).toBeUndefined();
    expect(r.notes).toEqual(["Not changed: Rent, Jan 2027 was canceled (World); it stays done"]);
    expect(step(l, status("canceled"), policy).notes).toEqual([]);
  });

  test("a policy without outcomes ignores the status", () => {
    const l = link();
    expect(step(l, status("succeeded"), { mirror: true })).toEqual({ notes: [], memory: {} });
  });
});

describe("reconcile: changes by hand", () => {
  test("the person reopening what the policy settled stands while the record says the same", () => {
    const policy = { ...ALL, mirror: true };
    const l = link();
    step(l, status("succeeded"), policy);
    byHand(l, { outcome: "open" });
    expect(step(l, status("succeeded"), policy).outcome).toBeUndefined();
    expect(l.memory.applied).toBeUndefined();
    expect(step(l, status("succeeded"), policy)).toEqual({ notes: [], memory: l.memory });
    // A new state of the record is a new level: the policy acts on it.
    expect(step(l, status("failed"), policy).outcome?.to).toBe("failed");
  });

  test("an outcome set by hand isn't overridden; a note says what the record says", () => {
    const l = link();
    step(l, status("open"), ALL);
    byHand(l, { outcome: "failed" });
    const r = step(l, status("succeeded"), ALL);
    expect(r.outcome).toBeUndefined();
    expect(r.notes).toEqual(["Not changed: Rent, Jan 2027 is done (World); it was marked failed by hand"]);
    expect(step(l, status("succeeded"), ALL).notes).toEqual([]);
  });

  test("the same outcome by hand isn't the policy's, so mirror doesn't reopen it", () => {
    const policy = { ...ALL, mirror: true };
    const l = link();
    step(l, status("open"), policy);
    byHand(l, { outcome: "succeeded" });
    step(l, status("succeeded"), policy);
    expect(l.memory.applied).toBeUndefined();
    const r = step(l, status("open"), policy);
    expect(r.outcome).toBeUndefined();
    expect(r.notes).toEqual(["Not reopened: Rent, Jan 2027 is open again (World); it was marked done by hand"]);
  });

  test("manual says the consumer knows someone else set the item, even to what the policy set", () => {
    const policy = { ...ALL, mirror: true };
    const l = link();
    step(l, status("succeeded"), policy);
    // The person reopened and settled it again: same outcome, but theirs.
    l.item = { outcome: "succeeded", manual: { outcome: true } };
    const r = step(l, status("open"), policy);
    expect(r.outcome).toBeUndefined();
    expect(r.notes).toEqual(["Not reopened: Rent, Jan 2027 is open again (World); it was marked done by hand"]);
  });

  test("a person's settled item isn't noted as open again at link time", () => {
    const l = link({ outcome: "succeeded" });
    expect(step(l, status("open"), { ...ALL, mirror: true })).toEqual({ notes: [], memory: { wanted: "open" } });
  });
});

describe("reconcile: missed and repeated signals", () => {
  test("a round trip missed entirely changes nothing", () => {
    const policy = { ...ALL, mirror: true };
    const l = link();
    step(l, status("succeeded"), policy);
    // open, then succeeded again, both missed.
    expect(step(l, status("succeeded"), policy)).toEqual({ notes: [], memory: l.memory });
  });

  test("a missed intermediate state lands on the current one", () => {
    const l = link();
    step(l, status("open"), { ...ALL, mirror: true });
    // succeeded, then failed: only failed is seen.
    expect(step(l, status("failed"), ALL).outcome?.to).toBe("failed");
    // canceled then open, missed; succeeded seen.
    expect(step(l, status("succeeded"), ALL).outcome?.to).toBe("succeeded");
  });

  test("the first reconcile after linking applies the record's current state", () => {
    const l = link();
    expect(step(l, status("canceled"), ALL).outcome?.to).toBe("canceled");
  });

  test("random sequences: reconciling again always changes nothing, and the item only moves for a reason", () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const pick = <T,>(list: readonly T[]) => list[rand(list.length)]!;
    const policies: LinkPolicy[] = [
      { ...ALL, mirror: true },
      { ...ALL },
      { outcomes: ["succeeded"], cancelWhen: ["archived", "deleted"], mirror: true },
      { cancelWhen: ["ended"], condition: "low", mirror: true, due: { date: "due", daysBefore: 2 } },
      { outcomes: ["succeeded", "failed"], cancelWhen: ["deleted", "ended"], condition: "low", due: { date: "due" } },
    ];
    for (let run = 0; run < 300; run++) {
      const policy = pick(policies);
      const l = link();
      for (let i = 0; i < 12; i++) {
        if (rand(4) === 0) byHand(l, rand(2) ? { outcome: pick(RECORD_STATUSES) } : { due: `2027-02-0${1 + rand(9)}` });
        const facets: RecordFacets = {
          ...(rand(4) && { status: { state: pick(RECORD_STATUSES) } }),
          ...(rand(3) === 0 && { existence: pick(["active", "archived", "deleted"] as const) }),
          ...(rand(3) === 0 && { phase: { state: pick(["upcoming", "active", "ended"] as const) } }),
          ...(rand(2) && { conditions: [{ id: "low", label: "Low balance", on: pick([true, false, "unknown"] as const) }] }),
          ...(rand(3) && { dates: [{ id: "due", label: "Due", date: `2027-01-1${rand(10)}`, kind: "due" as const }] }),
        };
        const before = l.item;
        const r = step(l, facets, policy);
        if (r.outcome) expect(r.outcome.to).not.toBe(before.outcome);
        if (r.due) expect(r.due.to).not.toBe(before.due);
        expect(r.outcome === undefined || r.outcome.reason.length > 0).toBe(true);
        expect(linkMemoryProblem(l.memory)).toBeUndefined();
        expect(reconcile(facets, policy, l.memory, l.item, ctx)).toEqual({ notes: [], memory: l.memory });
      }
    }
  });
});

describe("reconcile: existence and phase", () => {
  const policy: LinkPolicy = { outcomes: ["succeeded", "failed", "canceled"], cancelWhen: ["archived", "deleted", "ended"], mirror: true };

  test("archived or deleted cancels an open item; back again reopens it", () => {
    const l = link();
    step(l, { existence: "archived" }, policy);
    expect(l.item.outcome).toBe("canceled");
    expect(l.reasons).toEqual(["Canceled: Rent, Jan 2027 was archived (World)"]);
    step(l, {}, policy);
    expect(l.item.outcome).toBe("open");
    expect(l.reasons).toEqual(["Reopened: Rent, Jan 2027 is back (World)"]);
    // A record the provider no longer answers for: the consumer passes { existence: "deleted" }.
    step(l, { existence: "deleted" }, policy);
    expect(l.reasons).toEqual(["Canceled: Rent, Jan 2027 was deleted (World)"]);
  });

  test("only the listed kinds cancel", () => {
    const l = link();
    expect(step(l, { existence: "archived" }, { cancelWhen: ["deleted"] }).outcome).toBeUndefined();
    expect(step(l, { existence: "deleted" }, { cancelWhen: ["deleted"] }).outcome?.to).toBe("canceled");
  });

  test("archiving a record that succeeded keeps the item succeeded", () => {
    const l = link();
    step(l, status("succeeded"), policy);
    expect(step(l, { ...status("succeeded"), existence: "archived" }, policy)).toEqual({ notes: [], memory: l.memory });
    expect(l.item.outcome).toBe("succeeded");
  });

  test("a status after a cancel by archiving corrects the item; deleting what succeeded keeps it", () => {
    const l = link();
    step(l, { existence: "archived" }, policy);
    expect(step(l, { ...status("succeeded"), existence: "archived" }, policy).outcome?.to).toBe("succeeded");
    expect(step(l, { existence: "deleted" }, policy)).toEqual({ notes: [], memory: l.memory });
    expect(l.item.outcome).toBe("succeeded");
  });

  test("a closing rule that now says otherwise gives way to the next one", () => {
    const l = link();
    step(l, { conditions: [{ id: "low", label: "Low balance", on: false }] }, { ...policy, condition: "low" });
    expect(step(l, { conditions: [{ id: "low", label: "Low balance", on: true }], existence: "archived" }, { ...policy, condition: "low" }).outcome).toEqual({
      to: "canceled",
      rule: "existence",
      reason: "Canceled: Rent, Jan 2027 was archived (World)",
    });
  });

  test("ended cancels; upcoming or active again reopens with mirror", () => {
    const l = link();
    step(l, { phase: { state: "active" } }, policy, { title: "Lease", source: "World" });
    const r = step(l, { phase: { state: "ended", ends: "2027-06-30", reason: "not renewed" } }, policy, { title: "Lease", source: "World" });
    expect(r.outcome).toEqual({ to: "canceled", rule: "phase", reason: "Canceled: Lease has ended (World: not renewed)" });
    expect(step(l, { phase: { state: "active" } }, policy, { title: "Lease", source: "World" }).outcome?.reason).toBe("Reopened: Lease is under way again (World)");
    expect(step(l, {}, { cancelWhen: ["ended"] }).outcome).toBeUndefined();
  });
});

describe("reconcile: conditions", () => {
  const policy: LinkPolicy = { condition: "service-due", mirror: true };
  const car = { title: "Car", source: "World" };
  const cond = (on: boolean | "unknown", reason?: string): RecordFacets => ({ conditions: [{ id: "service-due", label: "Service due", on, ...(reason && { reason }) }] });

  test("open while on, settled when off, open again when it comes back on", () => {
    const l = link();
    expect(step(l, cond(true), policy, car)).toEqual({ notes: [], memory: { wanted: "open" } });
    const off = step(l, cond(false, "serviced at 60,000 mi"), policy, car);
    expect(off.outcome).toEqual({ to: "succeeded", rule: "condition", reason: "Settled: Service due no longer applies to Car (World: serviced at 60,000 mi)" });
    expect(step(l, cond(true), policy, car).outcome?.reason).toBe("Reopened: Service due applies to Car again (World)");
  });

  test("unknown or missing says nothing", () => {
    const l = link();
    step(l, cond(false), policy, car);
    expect(step(l, cond("unknown"), policy, car).outcome).toBeUndefined();
    expect(step(l, {}, policy, car).outcome).toBeUndefined();
    expect(l.item.outcome).toBe("succeeded");
  });

  test("without mirror it settles but doesn't reopen, once noted", () => {
    const l = link();
    step(l, cond(false), { condition: "service-due" }, car);
    const r = step(l, cond(true), { condition: "service-due" }, car);
    expect(r.outcome).toBeUndefined();
    expect(r.notes).toEqual(["Not reopened: Service due applies to Car again (World); this link doesn't reopen what it closed"]);
  });

  test("the status outranks a condition", () => {
    const l = link();
    step(l, cond(false), { ...policy, outcomes: ["failed"] }, car);
    expect(step(l, { ...cond(false), ...status("failed") }, { ...policy, outcomes: ["failed"] }, car).outcome?.to).toBe("failed");
  });
});

describe("reconcile: due dates", () => {
  const due = (date: string, extra: Partial<RecordFacets> = {}): RecordFacets => ({ dates: [{ id: "due", label: "Due", date, kind: "due" }], ...extra });
  const policy: LinkPolicy = { due: { date: "due" } };

  test("the item starts with the record's deadline and follows it", () => {
    const l = link();
    expect(step(l, due("2027-01-05"), policy).due).toEqual({ to: "2027-01-05", reason: "Due Jan 5, 2027: “Due” of Rent, Jan 2027 (World)" });
    expect(step(l, due("2027-01-05"), policy)).toEqual({ notes: [], memory: l.memory });
    expect(step(l, due("2027-01-12"), policy).due).toEqual({ to: "2027-01-12", reason: "Due date moved to Jan 12, 2027: “Due” of Rent, Jan 2027 (World)" });
    expect(l.item.due).toBe("2027-01-12");
  });

  test("days before", () => {
    const l = link();
    expect(step(l, due("2027-01-05"), { due: { date: "due", daysBefore: 7 } }).due?.reason).toBe("Due Dec 29, 2026: 7 days before “Due” of Rent, Jan 2027 (World)");
    expect(step(l, due("2027-01-05"), { due: { date: "due", daysBefore: 1 } }).due?.reason).toBe("Due Jan 4, 2027: 1 day before “Due” of Rent, Jan 2027 (World)");
  });

  test("after the person changes the item's date, theirs wins and a note says the deadline moved, once", () => {
    const l = link();
    step(l, due("2027-01-05"), policy);
    byHand(l, { due: "2027-01-09" });
    expect(step(l, due("2027-01-05"), policy)).toEqual({ notes: [], memory: { dueRule: "due-0", deadline: "2027-01-05" } });
    const moved = step(l, due("2027-01-20"), policy);
    expect(moved.due).toBeUndefined();
    expect(moved.notes).toEqual(["Deadline moved to Jan 20, 2027: “Due” of Rent, Jan 2027 (World); kept Jan 9, 2027, set by hand"]);
    expect(step(l, due("2027-01-20"), policy).notes).toEqual([]);
    expect(l.item.due).toBe("2027-01-09");
  });

  test("a date cleared by hand stays cleared", () => {
    const l = link();
    step(l, due("2027-01-05"), policy);
    byHand(l, { due: undefined });
    step(l, due("2027-01-05"), policy);
    expect(step(l, due("2027-01-07"), policy).notes).toEqual(["Deadline moved to Jan 7, 2027: “Due” of Rent, Jan 2027 (World); kept no due date, as set by hand"]);
  });

  test("manual.due: the consumer knows the person set it, even to the same date", () => {
    const l = link();
    step(l, due("2027-01-05"), policy);
    l.item = { ...l.item, manual: { due: true } };
    expect(step(l, due("2027-01-08"), policy).due).toBeUndefined();
  });

  test("a deadline that disappears keeps the item's date, noted once, and is followed again when it comes back", () => {
    const l = link();
    step(l, due("2027-01-05"), policy);
    expect(step(l, {}, policy).notes).toEqual(["No deadline: Rent, Jan 2027 has no “due” date any more (World); kept Jan 5, 2027"]);
    expect(step(l, {}, policy).notes).toEqual([]);
    expect(step(l, due("2027-01-15"), policy).due?.to).toBe("2027-01-15");
  });

  test("a date that isn't there yet is applied when it appears", () => {
    const l = link();
    expect(step(l, {}, policy)).toEqual({ notes: [], memory: {} });
    expect(step(l, due("2027-03-01"), policy).due?.to).toBe("2027-03-01");
  });

  test("editing the policy is the person's choice: the new rule applies over their date", () => {
    const l = link();
    step(l, due("2027-01-05"), policy);
    byHand(l, { due: "2027-01-09" });
    step(l, due("2027-01-05"), policy);
    expect(step(l, due("2027-01-05"), { due: { date: "due", daysBefore: 3 } }).due?.to).toBe("2027-01-02");
    // Removing the rule forgets it and leaves the item's date.
    expect(step(l, due("2027-01-05"), {})).toEqual({ notes: [], memory: {} });
    expect(l.item.due).toBe("2027-01-02");
  });

  test("dates don't move while the item is closed, and catch up when it reopens", () => {
    const p: LinkPolicy = { ...ALL, mirror: true, due: { date: "due" } };
    const l = link();
    step(l, due("2027-01-05", status("open")), p);
    step(l, due("2027-01-05", status("succeeded")), p);
    expect(step(l, due("2027-01-30", status("succeeded")), p)).toEqual({ notes: [], memory: l.memory });
    const reopened = step(l, due("2027-01-30", status("open")), p);
    expect(reopened.outcome?.to).toBe("open");
    expect(reopened.due?.to).toBe("2027-01-30");
  });

  test("a yearly birthday: the next one, a week before, moving on once it's passed", () => {
    const mum = { title: "Mum", source: "World" };
    const facets: RecordFacets = { dates: [{ id: "birthday", label: "Birthday", date: "1960-03-12", kind: "birthday", repeats: { freq: "yearly", interval: 1 } }] };
    const p: LinkPolicy = { due: { date: "birthday", daysBefore: 7 } };
    const l = link();
    expect(step(l, facets, p, { ...mum, today: "2027-03-01" }).due?.reason).toBe("Due Mar 5, 2027: 7 days before “Birthday” of Mum (World)");
    expect(step(l, facets, p, { ...mum, today: "2027-03-12" }).due).toBeUndefined();
    expect(step(l, facets, p, { ...mum, today: "2027-03-13" }).due?.to).toBe("2028-03-05");
  });

  test("reason lines write dates by the preferences given, or the plugin's standing ones", () => {
    const facets: RecordFacets = { dates: [{ id: "due", label: "Due", date: "2027-01-05", kind: "due" }] };
    const gb = { region: "GB", hourCycle: "h23" } as const;
    expect(step(link(), facets, { due: { date: "due" } }, { ...ctx, prefs: gb }).due?.reason).toBe("Due 5 Jan 2027: “Due” of Rent, Jan 2027 (World)");
    setLocalPreferences({ ...DEFAULT_PREFERENCES, region: "HU" });
    expect(step(link(), facets, { due: { date: "due" } }).due?.reason).toBe("Due 5 Jan 2027: “Due” of Rent, Jan 2027 (World)");
    expect(() => step(link(), facets, { due: { date: "due" } }, { ...ctx, prefs: "GB" as never })).toThrow("reconcile: context.prefs");
  });

  test("a passport's expiry, a software update's due date", () => {
    const passport: RecordFacets = { phase: { state: "active", starts: "2021-06-30", ends: "2031-06-30" }, dates: [{ id: "expires", label: "Expires", date: "2031-06-30", kind: "expires" }] };
    const l = link();
    step(l, passport, { due: { date: "expires", daysBefore: 180 }, cancelWhen: ["ended"] }, { title: "Passport", source: "World" });
    expect(l.item.due).toBe("2031-01-01");
    const update: RecordFacets = { status: { state: "succeeded", reason: "installed 2.4.1" }, dates: [{ id: "due", label: "Due", date: "2027-01-10", kind: "due" }] };
    const u = link();
    const r = step(u, update, { outcomes: ["succeeded"], due: { date: "due" } }, { title: "Xcode 17", source: "Upkeep" });
    expect(r.outcome?.reason).toBe("Settled: Xcode 17 is done (Upkeep: installed 2.4.1)");
    expect(r.due).toBeUndefined();
  });
});
