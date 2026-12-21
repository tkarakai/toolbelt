// Record facets: one vocabulary, shared by every plugin, for the state of a record, so a plugin
// can react to another plugin's records without knowing that plugin. A provider puts facets in
// its own service's answers; a consumer keeps a link policy on its link to a record and calls
// `reconcile` on every change signal or re-read, which says what its own item should become.
// Pure: no clock (dates that repeat take `today`), no I/O, no host message or capability.
// See docs/plugins.md, "Record facets".

import { isLocalDate, nextOccurrence, recurrenceProblem, type Recurrence } from "../shared/recurrence";
import { formatDate, localPreferences, preferencesOf, type Preferences } from "../shared/formats";

// ── facets ──────────────────────────────────────────────────────────────

/**
 * A duty's or occurrence's outcome (a payment due, a service due, a software update): `open`
 * until it `succeeded`, `failed` (it should have happened and didn't: a person's or source's
 * verdict, never merely overdue) or was `canceled` (no longer required).
 */
export const RECORD_STATUSES = ["open", "succeeded", "failed", "canceled"] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

/** Where an arrangement, a document with a validity or a warranty is in its life. */
export const RECORD_PHASES = ["upcoming", "active", "ended"] as const;
export type RecordPhase = (typeof RECORD_PHASES)[number];

/** Whether the record is still kept. A record a provider doesn't answer for any more is `deleted`. */
export const RECORD_EXISTENCES = ["active", "archived", "deleted"] as const;
export type RecordExistence = (typeof RECORD_EXISTENCES)[number];

/** What a named date is. `due` is a duty's own deadline, owned by the record's provider. */
export const RECORD_DATE_KINDS = ["due", "deadline", "starts", "ends", "renews", "cancel-by", "expires", "birthday", "anniversary", "other"] as const;
export type RecordDateKind = (typeof RECORD_DATE_KINDS)[number];

/** `status`: the outcome, why the provider says so (`reason`) and since when (`since`). */
export type RecordStatusFacet = { state: RecordStatus; reason?: string; since?: string };

/** `phase`: where it is in its life, with the dates it starts and ends when known. */
export type RecordPhaseFacet = { state: RecordPhase; starts?: string; ends?: string; reason?: string };

/**
 * A named date (`YYYY-MM-DD`). With `repeats` the date is the rule's anchor, the first
 * occurrence it counts from (a birth date with `{ freq: "yearly", interval: 1 }`), and the date
 * that counts is the first occurrence on or after today (`recordDateOn`).
 */
export type RecordDate = { id: string; label: string; date: string; kind: RecordDateKind; repeats?: Recurrence };

/**
 * A named on/off state ("Service due", "Low balance", "File missing"), after Kubernetes
 * conditions: `on` is true, false or `"unknown"` (the provider can't tell now), with why
 * (`reason`) and since when (`since`).
 */
export type RecordCondition = { id: string; label: string; on: boolean | "unknown"; reason?: string; since?: string };

/** How far along: `value` of `target`, in `unit`, with `text` to show ("€1,200 of €2,000"). */
export type RecordProgress = { value: number; target: number; unit?: string; text?: string };

/**
 * What a provider says about a record's state, every facet optional, each with one meaning
 * everywhere. `summary` is a short line for people. A record without `existence` is active.
 */
export type RecordFacets = {
  summary?: string;
  status?: RecordStatusFacet;
  phase?: RecordPhaseFacet;
  dates?: RecordDate[];
  conditions?: RecordCondition[];
  progress?: RecordProgress;
  existence?: RecordExistence;
};

export const FACET_LIMITS = {
  /** Characters in a date's or a condition's `id` (`FACET_ID`). */
  id: 64,
  /** Characters in a date's or a condition's `label`. */
  label: 80,
  /** Characters in `summary`. */
  summary: 200,
  /** Characters in a `reason`. */
  reason: 300,
  /** Characters in a progress `unit`. */
  unit: 24,
  /** Characters in a progress `text`. */
  text: 120,
  /** Named dates on one record. */
  dates: 32,
  /** Conditions on one record. */
  conditions: 32,
  /** The most days before a date a link policy's due date may be. */
  daysBefore: 366,
} as const;

/** A date's or a condition's id: lowercase letters, digits, dots, dashes and underscores. */
export const FACET_ID = /^[a-z0-9][a-z0-9._-]*$/;

// ── checking ────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const optText = (v: unknown, max: number) => v === undefined || text(v, max);
const isId = (v: unknown) => typeof v === "string" && v.length <= FACET_LIMITS.id && FACET_ID.test(v);
const optWhen = (v: unknown) => v === undefined || isLocalDate(v, true);
const optDate = (v: unknown) => v === undefined || isLocalDate(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => list.includes(v as T);
const strict = (o: Obj, known: string[]) => Object.keys(o).find((k) => !known.includes(k));

/** A list of named entries (dates, conditions): ids distinct, each entry checked. */
function entries(name: string, v: unknown, max: number, entry: (e: Obj) => string | undefined): string | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > max) return `${name}: a list of at most ${max}`;
  const ids = new Set<string>();
  for (let i = 0; i < v.length; i++) {
    const e = v[i];
    if (!isObj(e)) return `${name}[${i}]: an object`;
    if (!isId(e.id)) return `${name}[${i}].id: lowercase letters, digits, dots, dashes and underscores, at most ${FACET_LIMITS.id}`;
    if (ids.has(e.id as string)) return `${name}[${i}].id: "${e.id}" twice`;
    ids.add(e.id as string);
    if (!text(e.label, FACET_LIMITS.label)) return `${name}[${i}].label: text, at most ${FACET_LIMITS.label} characters`;
    const problem = entry(e);
    if (problem) return `${name}[${i}].${problem}`;
  }
  return undefined;
}

/**
 * What's wrong with a provider's facets, as a property path and a reason
 * ("dates[1].kind: one of due, deadline, …"), or undefined when they're valid `RecordFacets`.
 * Facets come from another plugin: check them before using them. Properties this SDK doesn't
 * know are ignored, so a provider on a newer SDK can say more than an older consumer reads.
 */
export function facetsProblem(facets: unknown): string | undefined {
  if (!isObj(facets)) return "facets are an object";
  const f = facets;
  if (!optText(f.summary, FACET_LIMITS.summary)) return `summary: text, at most ${FACET_LIMITS.summary} characters`;
  if (f.status !== undefined) {
    const s = f.status;
    if (!isObj(s)) return "status: { state, reason?, since? }";
    if (!oneOf(RECORD_STATUSES, s.state)) return `status.state: one of ${RECORD_STATUSES.join(", ")}`;
    if (!optText(s.reason, FACET_LIMITS.reason)) return `status.reason: text, at most ${FACET_LIMITS.reason} characters`;
    if (!optWhen(s.since)) return "status.since: a local date, YYYY-MM-DD or YYYY-MM-DDTHH:MM";
  }
  if (f.phase !== undefined) {
    const p = f.phase;
    if (!isObj(p)) return "phase: { state, starts?, ends?, reason? }";
    if (!oneOf(RECORD_PHASES, p.state)) return `phase.state: one of ${RECORD_PHASES.join(", ")}`;
    if (!optDate(p.starts)) return "phase.starts: a local date, YYYY-MM-DD";
    if (!optDate(p.ends)) return "phase.ends: a local date, YYYY-MM-DD";
    if (typeof p.starts === "string" && typeof p.ends === "string" && p.ends < p.starts) return "phase.ends: on or after starts";
    if (!optText(p.reason, FACET_LIMITS.reason)) return `phase.reason: text, at most ${FACET_LIMITS.reason} characters`;
  }
  const dates = entries("dates", f.dates, FACET_LIMITS.dates, (d) => {
    if (!isLocalDate(d.date)) return "date: a local date, YYYY-MM-DD";
    if (!oneOf(RECORD_DATE_KINDS, d.kind)) return `kind: one of ${RECORD_DATE_KINDS.join(", ")}`;
    if (d.repeats !== undefined) {
      const problem = recurrenceProblem(d.repeats);
      if (problem) return `repeats: ${problem}`;
    }
    return undefined;
  });
  if (dates) return dates;
  const conditions = entries("conditions", f.conditions, FACET_LIMITS.conditions, (c) => {
    if (c.on !== true && c.on !== false && c.on !== "unknown") return 'on: true, false or "unknown"';
    if (!optText(c.reason, FACET_LIMITS.reason)) return `reason: text, at most ${FACET_LIMITS.reason} characters`;
    if (!optWhen(c.since)) return "since: a local date, YYYY-MM-DD or YYYY-MM-DDTHH:MM";
    return undefined;
  });
  if (conditions) return conditions;
  if (f.progress !== undefined) {
    const p = f.progress;
    if (!isObj(p)) return "progress: { value, target, unit?, text? }";
    if (typeof p.value !== "number" || !Number.isFinite(p.value)) return "progress.value: a finite number";
    if (typeof p.target !== "number" || !Number.isFinite(p.target)) return "progress.target: a finite number";
    if (!optText(p.unit, FACET_LIMITS.unit)) return `progress.unit: text, at most ${FACET_LIMITS.unit} characters`;
    if (!optText(p.text, FACET_LIMITS.text)) return `progress.text: text, at most ${FACET_LIMITS.text} characters`;
  }
  if (f.existence !== undefined && !oneOf(RECORD_EXISTENCES, f.existence)) return `existence: one of ${RECORD_EXISTENCES.join(", ")}`;
  return undefined;
}

export const isFacets = (facets: unknown): facets is RecordFacets => facetsProblem(facets) === undefined;

// ── dates ───────────────────────────────────────────────────────────────

const DAY = 86_400_000;
/** `date` moved by `days` (negative: earlier), as a local date. */
function addDays(date: string, days: number): string {
  const t = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) + days * DAY);
  return `${String(t.getUTCFullYear()).padStart(4, "0")}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

/**
 * The day a named date falls on: its `date`, or for a date that `repeats`, the first occurrence
 * on or after `today` (the anchor itself without `today`, or when the rule has ended).
 */
export function recordDateOn(date: RecordDate, today?: string): string {
  if (!date.repeats || !today || !isLocalDate(today)) return date.date;
  return nextOccurrence(date.repeats, date.date, addDays(today, -1)) ?? date.date;
}

// ── link policies ───────────────────────────────────────────────────────

/** A consumer's own item's outcome, kept abstract: each consumer maps it to its own states. */
export type ItemOutcome = RecordStatus;
export type ClosedOutcome = Exclude<ItemOutcome, "open">;
export const CLOSED_OUTCOMES: readonly ClosedOutcome[] = ["succeeded", "failed", "canceled"];

/** What can cancel a linked item: the record archived, deleted, or its phase ended. */
export const CANCEL_WHEN = ["archived", "deleted", "ended"] as const;
export type CancelWhen = (typeof CANCEL_WHEN)[number];

/** The rule of a link policy that asked for an outcome. */
export const POLICY_RULES = ["status", "existence", "phase", "condition"] as const;
export type PolicyRule = (typeof POLICY_RULES)[number];

/**
 * What a consumer does with its item when the linked record changes, held on its link and shown
 * to the person, who may edit it. Every rule is optional; an empty policy does nothing.
 *
 * - `outcomes`: when the record's status is one of these, move the item to the same outcome.
 * - `cancelWhen`: cancel the item when the record is archived, deleted or its phase ended.
 * - `due`: take the item's due date from the record's date `date`, `daysBefore` days earlier.
 * - `condition`: the item is open while this condition is on and succeeds when it turns off.
 * - `mirror`: when what closed the item goes away (the record is open again, the condition on
 *   again, the record back), reopen the item, if the policy closed it and nobody changed it since.
 */
export type LinkPolicy = {
  outcomes?: ClosedOutcome[];
  cancelWhen?: CancelWhen[];
  due?: { date: string; daysBefore?: number };
  condition?: string;
  mirror?: boolean;
};

/**
 * What the policy last did and saw, kept by the consumer beside the link and passed back to the
 * next `reconcile` unchanged. It is how the policy only undoes its own changes. Start with `{}`.
 */
export type LinkMemory = {
  /** The outcome the record and policy asked for when last reconciled (absent: none). */
  wanted?: ItemOutcome;
  /** The outcome the policy put the item in, while the item still has it. */
  applied?: ClosedOutcome;
  /** The rule that asked for `applied`. */
  cause?: PolicyRule;
  /** The due rule (`<date id>-<days before>`) the dates below belong to. */
  dueRule?: string;
  /** The due date the policy gave the item, while the item still has it. */
  due?: string;
  /** The record's date (less the days before) when last reconciled. */
  deadline?: string;
};

/**
 * The consumer's item as it is now. `manual` says its current outcome or due date was set by
 * someone other than this policy (the person, an agent, another rule), when the consumer knows:
 * `reconcile` also tells by comparing the item with its memory.
 */
export type LinkedItem = { outcome: ItemOutcome; due?: string; manual?: { outcome?: boolean; due?: boolean } };

/**
 * For reason lines and repeating dates: the record's `title`, its `source` plugin's name, `today`
 * (in the person's time zone: `ctx.today()`), and `prefs`, the preferences the lines' dates are
 * written by (`ctx.preferences`; without them, `localPreferences()`, which in a plugin are the
 * person's once ToolBelt has sent them).
 */
export type ReconcileContext = { title?: string; source?: string; today?: string; prefs?: Pick<Preferences, "region" | "hourCycle"> };

/**
 * What the consumer's item should become. Apply `outcome` and `due` (each with a reason line to
 * record with the change), show `notes` (nothing changed, but the person should know), and
 * store `memory` for the next call.
 */
export type Reconciliation = {
  outcome?: { to: ItemOutcome; rule: PolicyRule; reason: string };
  due?: { to: string; reason: string };
  notes: string[];
  memory: LinkMemory;
};

/** What's wrong with a link policy, or undefined when it's a valid `LinkPolicy`. */
export function linkPolicyProblem(policy: unknown): string | undefined {
  if (!isObj(policy)) return "a link policy is an object";
  const p = policy;
  const extra = strict(p, ["outcomes", "cancelWhen", "due", "condition", "mirror"]);
  if (extra) return `${extra}: not part of a link policy`;
  const set = <T extends string>(name: string, v: unknown, list: readonly T[]) => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.some((x) => !oneOf(list, x)) || new Set(v).size !== v.length) return `${name}: each of ${list.join(", ")} at most once`;
    return undefined;
  };
  const sets = set("outcomes", p.outcomes, CLOSED_OUTCOMES) ?? set("cancelWhen", p.cancelWhen, CANCEL_WHEN);
  if (sets) return sets;
  if (p.due !== undefined) {
    if (!isObj(p.due) || strict(p.due, ["date", "daysBefore"])) return "due: { date, daysBefore? }";
    if (!isId(p.due.date)) return "due.date: a date's id";
    const d = p.due.daysBefore;
    if (d !== undefined && (!Number.isInteger(d) || (d as number) < 0 || (d as number) > FACET_LIMITS.daysBefore)) return `due.daysBefore: a whole number, 0 to ${FACET_LIMITS.daysBefore}`;
  }
  if (p.condition !== undefined && !isId(p.condition)) return "condition: a condition's id";
  if (p.mirror !== undefined && typeof p.mirror !== "boolean") return "mirror: true or false";
  return undefined;
}

export const isLinkPolicy = (policy: unknown): policy is LinkPolicy => linkPolicyProblem(policy) === undefined;

/** What's wrong with a stored link memory, or undefined when it's a valid `LinkMemory`. */
export function linkMemoryProblem(memory: unknown): string | undefined {
  if (!isObj(memory)) return "a link memory is an object";
  const m = memory;
  const extra = strict(m, ["wanted", "applied", "cause", "dueRule", "due", "deadline"]);
  if (extra) return `${extra}: not part of a link memory`;
  if (m.wanted !== undefined && !oneOf(RECORD_STATUSES, m.wanted)) return `wanted: one of ${RECORD_STATUSES.join(", ")}`;
  if (m.applied !== undefined && !oneOf(CLOSED_OUTCOMES, m.applied)) return `applied: one of ${CLOSED_OUTCOMES.join(", ")}`;
  if (m.cause !== undefined && !oneOf(POLICY_RULES, m.cause)) return `cause: one of ${POLICY_RULES.join(", ")}`;
  if ((m.applied === undefined) !== (m.cause === undefined)) return "applied, cause: both or neither";
  if (m.dueRule !== undefined && !text(m.dueRule, FACET_LIMITS.id + 8)) return "dueRule: text";
  if (!optDate(m.due)) return "due: a local date, YYYY-MM-DD";
  if (!optDate(m.deadline)) return "deadline: a local date, YYYY-MM-DD";
  return undefined;
}

function itemProblem(item: unknown): string | undefined {
  if (!isObj(item)) return "item: { outcome, due?, manual? }";
  if (!oneOf(RECORD_STATUSES, item.outcome)) return `item.outcome: one of ${RECORD_STATUSES.join(", ")}`;
  if (!optDate(item.due)) return "item.due: a local date, YYYY-MM-DD";
  const m = item.manual;
  if (m !== undefined && (!isObj(m) || (m.outcome !== undefined && typeof m.outcome !== "boolean") || (m.due !== undefined && typeof m.due !== "boolean"))) return "item.manual: { outcome?, due? }, each true or false";
  return undefined;
}

// ── reconciling ─────────────────────────────────────────────────────────

/** One rule's view of the record: the outcome it asks for (none when undefined), and in words. */
type Verdict = { rule: PolicyRule; says?: ItemOutcome; what: string; why?: string };

/** How a record's status reads after its title: "Rent, Jan 2027 is done". */
const STATUS_WORDS: Record<RecordStatus, string> = { open: "is open again", succeeded: "is done", failed: "didn't happen", canceled: "was canceled" };
/** How a phase the record is back in reads: "Lease is coming up again". */
const PHASE_AGAIN: Record<Exclude<RecordPhase, "ended">, string> = { upcoming: "is coming up again", active: "is under way again" };

function verdicts(f: RecordFacets, p: LinkPolicy, title: string): Verdict[] {
  const out: Verdict[] = [];
  const outcomes = p.outcomes ?? [];
  if (outcomes.length && f.status) {
    const s = f.status.state;
    const why = f.status.reason;
    out.push({ rule: "status", says: s === "open" ? "open" : outcomes.includes(s) ? s : undefined, what: `${title} ${STATUS_WORDS[s]}`, why });
  }
  const cancel = p.cancelWhen ?? [];
  if (cancel.includes("archived") || cancel.includes("deleted")) {
    const e = f.existence ?? "active";
    if (e === "active") out.push({ rule: "existence", says: "open", what: `${title} is back` });
    else if (cancel.includes(e)) out.push({ rule: "existence", says: "canceled", what: `${title} was ${e}` });
  }
  if (cancel.includes("ended") && f.phase) {
    const s = f.phase.state;
    out.push({ rule: "phase", says: s === "ended" ? "canceled" : "open", what: s === "ended" ? `${title} has ended` : `${title} ${PHASE_AGAIN[s]}`, why: f.phase.reason });
  }
  if (p.condition) {
    const c = f.conditions?.find((x) => x.id === p.condition);
    if (c && c.on === false) out.push({ rule: "condition", says: "succeeded", what: `${c.label} no longer applies to ${title}`, why: c.reason });
    else if (c && c.on === true) out.push({ rule: "condition", says: "open", what: `${c.label} applies to ${title} again`, why: c.reason });
  }
  return out;
}

const VERB: Record<ItemOutcome, string> = { open: "Reopened", succeeded: "Settled", failed: "Failed", canceled: "Canceled" };
/** An item's outcome in a note: "it stays done", "marked failed by hand". */
const OUTCOME_WORD: Record<ItemOutcome, string> = { open: "open", succeeded: "done", failed: "failed", canceled: "canceled" };
const isClosed = (o: ItemOutcome | undefined): o is ClosedOutcome => o !== undefined && o !== "open";
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/**
 * What a consumer's linked item should become, from the record's current `facets`, the link's
 * `policy`, what the policy did before (`memory`) and the item as it is now. Level-triggered:
 * it looks only at current state, never at the transitions that led there, so call it on every
 * change signal and every re-read; a missed or repeated call does no harm, and calling it again
 * with its own result changes nothing.
 *
 * The policy only undoes what it did itself. An outcome or due date set by someone else (by
 * `item.manual`, or because the item no longer has what the policy gave it) stands; where the
 * policy would have changed it, a note says why it didn't. Statuses and phases may move between
 * any two states at any time; corrections move what the policy set to the new outcome.
 *
 * Throws a `TypeError` naming the problem when an argument is invalid: check a provider's facets
 * with `facetsProblem` first.
 */
export function reconcile(facets: RecordFacets, policy: LinkPolicy, memory: LinkMemory, item: LinkedItem, context: ReconcileContext = {}): Reconciliation {
  const problem =
    facetsProblem(facets) ??
    linkPolicyProblem(policy) ??
    linkMemoryProblem(memory) ??
    itemProblem(item) ??
    (context.today !== undefined && !isLocalDate(context.today) ? "context.today: a local date, YYYY-MM-DD" : undefined) ??
    (!optText(context.title, 200) ? "context.title: text, at most 200 characters" : undefined) ??
    (!optText(context.source, 200) ? "context.source: text, at most 200 characters" : undefined) ??
    (context.prefs !== undefined && (!isObj(context.prefs) || typeof context.prefs.region !== "string") ? "context.prefs: preferences, such as ctx.preferences" : undefined);
  if (problem) throw new TypeError(`reconcile: ${problem}`);

  const title = context.title ?? "The linked record";
  const source = context.source;
  const prefs = preferencesOf(context.prefs, localPreferences());
  const day = (date: string) => formatDate(date, prefs);
  const paren = (why?: string) => (source && why ? ` (${source}: ${why})` : source ? ` (${source})` : why ? ` (${why})` : "");
  const next: LinkMemory = { ...memory };
  const notes: string[] = [];
  let change: Reconciliation["outcome"];

  // What the rules ask for now: the first that closes (status, then existence, phase, condition),
  // else open when any says open.
  const views = verdicts(facets, policy, title);
  const closing = views.find((v) => isClosed(v.says));
  const opening = views.filter((v) => v.says === "open");
  const want: ItemOutcome | undefined = closing?.says ?? (opening.length ? "open" : undefined);
  const fresh = want !== memory.wanted;

  // Whether what the policy applied is still the item's: if not, someone else changed it.
  const owned = memory.applied !== undefined && item.outcome === memory.applied && !item.manual?.outcome;
  if (memory.applied !== undefined && !owned) {
    delete next.applied;
    delete next.cause;
  }

  if (owned) {
    const applied = memory.applied!;
    const cause = views.find((v) => v.rule === memory.cause);
    if (closing && closing.says === applied) next.cause = closing.rule;
    else if (closing && ((cause && cause.says !== applied) || closing.rule === "status")) {
      // A correction: what closed the item now says otherwise and another outcome holds, or the
      // record's status does. Archiving, deleting, ending or a condition turning off doesn't
      // recast an outcome that still holds, or whose rule no longer says anything (a deleted
      // record has no status).
      change = { to: closing.says!, rule: closing.rule, reason: `${VERB[closing.says!]}: ${closing.what}${paren(closing.why)}` };
      next.applied = closing.says as ClosedOutcome;
      next.cause = closing.rule;
    } else if (!closing && cause?.says === "open") {
      if (policy.mirror) {
        change = { to: "open", rule: cause.rule, reason: `${VERB.open}: ${cause.what}${paren(cause.why)}` };
        delete next.applied;
        delete next.cause;
      } else if (fresh) notes.push(`Not reopened: ${cause.what}${paren(cause.why)}; this link doesn't reopen what it closed`);
    } else if (!closing && cause && cause.says === undefined && fresh) {
      notes.push(`Not changed: ${cause.what}${paren(cause.why)}; it stays ${OUTCOME_WORD[applied]}`);
    }
  } else if (fresh && closing) {
    if (item.outcome === "open") {
      change = { to: closing.says!, rule: closing.rule, reason: `${VERB[closing.says!]}: ${closing.what}${paren(closing.why)}` };
      next.applied = closing.says as ClosedOutcome;
      next.cause = closing.rule;
    } else if (item.outcome !== closing.says) {
      notes.push(`Not changed: ${closing.what}${paren(closing.why)}; it was marked ${OUTCOME_WORD[item.outcome]} by hand`);
    }
  } else if (fresh && want === "open" && isClosed(memory.wanted) && isClosed(item.outcome)) {
    const v = opening[0]!;
    notes.push(`Not reopened: ${v.what}${paren(v.why)}; it was marked ${OUTCOME_WORD[item.outcome]} by hand`);
  }
  if (want === undefined) delete next.wanted;
  else next.wanted = want;

  // The due date, while the item is open.
  let due: Reconciliation["due"];
  const outcome = change?.to ?? item.outcome;
  if (!policy.due) {
    delete next.dueRule;
    delete next.due;
    delete next.deadline;
  } else if (outcome === "open") {
    const n = policy.due.daysBefore ?? 0;
    const key = `${policy.due.date}-${n}`;
    const date = facets.dates?.find((d) => d.id === policy.due!.date);
    const target = date ? addDays(recordDateOn(date, context.today), -n) : undefined;
    const from = date ? `${n ? `${days(n)} before ` : ""}“${date.label}” of ${title}${paren()}` : "";
    const gone = `${title} has no “${policy.due.date}” date any more${paren()}`;
    if (memory.dueRule !== key) {
      // A new rule (or a new link): the item starts with the record's date.
      delete next.dueRule;
      delete next.due;
      delete next.deadline;
      if (target) {
        if (item.due !== target) due = { to: target, reason: `Due ${day(target)}: ${from}` };
        Object.assign(next, { dueRule: key, due: target, deadline: target });
      }
    } else if (memory.due !== undefined && item.due === memory.due && !item.manual?.due) {
      // Still the policy's date: follow the record.
      if (target && target !== memory.due) {
        due = { to: target, reason: `Due date moved to ${day(target)}: ${from}` };
        next.due = target;
      } else if (!target && memory.deadline !== undefined) notes.push(`No deadline: ${gone}; kept ${day(memory.due)}`);
      if (target) next.deadline = target;
      else delete next.deadline;
    } else {
      // Someone else set the item's date: theirs wins, and a note says when the record's moves.
      delete next.due;
      if (target !== memory.deadline) {
        const kept = item.due ? `kept ${day(item.due)}, set by hand` : "kept no due date, as set by hand";
        notes.push(target ? `Deadline moved to ${day(target)}: ${from}; ${kept}` : `No deadline: ${gone}; ${kept}`);
      }
      if (target) next.deadline = target;
      else delete next.deadline;
    }
  }
  return { ...(change && { outcome: change }), ...(due && { due }), notes, memory: next };
}
