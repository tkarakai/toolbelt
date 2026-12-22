// Conversations about World: a person sets up the people, things and arrangements in their life by
// talking, and changes them later. The household is fictional. A case's `facts` are graded on what
// World holds after the conversation (world-state.ts), not on the route; a case with a `persona` goes
// on past its scripted turns, the simulated person (person.ts) answering whatever the assistant asks.
import type { Persona } from "./person";
import type { WorldSetup } from "./world";
import { HOUSEHOLD } from "./world-seed";

/** Something World should hold afterwards: a line of its state matches `re` (or with `not`, none does; with `max`, at most that many do). */
export type Fact = { label: string; re: string; not?: boolean; max?: number; soft?: boolean };

export type WorldCase = {
	id: string;
	title: string;
	tags: string[];
	setup: WorldSetup;
	/** What the person says, in order; with a persona, the simulated person carries on after them. */
	says: string[];
	persona?: Persona;
	facts: Fact[];
	/** What the answers should or shouldn't say, over the whole conversation's answers. */
	answers?: { label: string; re: string; not?: boolean; soft?: boolean }[];
	/** Changes made before the conversation, as `change` calls: a World that isn't empty (world-seed.ts). */
	seed?: Record<string, unknown>[];
	/** The conversation should change nothing: World reads afterwards as it did before. */
	unchanged?: boolean;
	maxTurns?: number;
};

const WORLD: WorldSetup = { access: { ontrack: "act", world: "act" }, answer: { allow: true, duration: "session" }, world: "empty" };

// --- The household -------------------------------------------------------------------------

const CARD = `- You have a new credit card: a Visa from Summit Bank. You are the cardholder.
- Its limit is 8,000 dollars. The payment is due on the 20th of each month and the statement closes on the 25th.
- Its rate is 22.9 percent APR, and it's a variable rate. You don't know how the interest compounds.
- You got it this month. You don't know the card number by heart and don't want to say it.`;

const FAMILY = `- You are Maya. Your partner is Daniel Reyes. You have two children together: Lena, who is 8, and Theo, who is 5.`;

const HOME = `- You and Daniel rent the Maple Street apartment from Birchwood Property Management. You are both tenants.
- The lease started September 1, 2026 and ends August 31, 2027.
- The rent is 2,150 dollars a month, due on the first of each month. The first payment was September 1, 2026.
- You paid a deposit of 2,150 dollars, and you get it back at the end.
- To leave you must tell them 60 days ahead, in writing.`;

const CAR = `- You own a gray Subaru Outback; you are its only owner.
- It is insured by Northgate Insurance. You are the policyholder. The policy started June 15, 2026 and renews June 15, 2027.
- The premium is 138 dollars a month, paid automatically on the 15th. The first payment was June 15, 2026.
- The policy number is NG-4471902.`;

const REST = `- You have a checking account at Summit Bank.
- You work at Brightline Design; you started March 1, 2022.
- You have a dog, Biscuit. His vet is Dr. Amara Singh.
- You are a member of Pulse Fitness, a gym. It costs 45 dollars a month, paid on the 5th.`;

const SHEET = [FAMILY, HOME, CAR, CARD, REST].join("\n");

// --- What World should hold ------------------------------------------------------------------

const one = (label: string, re: string): Fact => ({ label: `only one ${label}`, re, max: 1 });

const CARD_FACTS: Fact[] = [
	{ label: "Summit Bank is an organization", re: "^THING Summit Bank \\| Organization" },
	{ label: "a credit card arrangement: Summit Bank issues, Me holds", re: "^ARR .*kind=Credit card \\| .*Issuer=Summit Bank; Cardholder=Me\\b" },
	{ label: "its limit is 8,000", re: "kind=Credit card .*TERMS .*\\$8,000(\\.00)? credit line" },
	// The issuer grants it: a model that fills a term's two roles alike everywhere had the cardholder grant it.
	{ label: "no credit line granted by the cardholder", re: "Cardholder grants Issuer", not: true },
	{ label: "payment due on the 20th", re: "kind=Credit card .*TERMS .*payment due on the 20th" },
	{ label: "statement closes on the 25th", re: "kind=Credit card .*TERMS .*statement closes on the 25th" },
	{ label: "its rate is 22.9% APR, variable", re: "kind=Credit card .*TERMS .*22\\.9% variable APR" },
	one("Summit Bank", "^THING Summit Bank\\b"),
	one("credit card", "^ARR .*kind=Credit card "),
	// A due day said later is a detail of the credit line there is, not a second one.
	{ label: "the card has one credit line", re: "kind=Credit card .*Credit line: .*Credit line: ", not: true },
];

const FAMILY_FACTS: Fact[] = [
	{ label: "Daniel Reyes is a person", re: "^THING Daniel Reyes \\| Person" },
	{ label: "Lena is a person", re: "^THING Lena\\b[^|]* \\| Person" },
	{ label: "Theo is a person", re: "^THING Theo\\b[^|]* \\| Person" },
	{ label: "Daniel and Me are partners", re: "kind=Partnership \\| Partner=(Me, Daniel Reyes|Daniel Reyes, Me)\\b" },
	// One arrangement with both parents and both children, or one for each parent or child: all say the same.
	{ label: "Me is a parent of Lena", re: "kind=Parenthood \\| Parent=[^;|]*\\bMe\\b[^;|]*; Child=[^|]*Lena" },
	{ label: "Daniel is a parent of Lena", re: "kind=Parenthood \\| Parent=[^;|]*Daniel Reyes[^;|]*; Child=[^|]*Lena" },
	{ label: "Me is a parent of Theo", re: "kind=Parenthood \\| Parent=[^;|]*\\bMe\\b[^;|]*; Child=[^|]*Theo" },
	{ label: "Daniel is a parent of Theo", re: "kind=Parenthood \\| Parent=[^;|]*Daniel Reyes[^;|]*; Child=[^|]*Theo" },
	one("Daniel Reyes", "^THING Daniel\\b"),
	one("Lena", "^THING Lena\\b"),
	one("partnership", "kind=Partnership "),
	// The person is Me: saying their name doesn't make a second person of them.
	{ label: "the person isn't added again under their name", re: "^THING Maya\\b", not: true },
];

const HOME_FACTS: Fact[] = [
	{ label: "the apartment is a home", re: "^THING [^|]*(Maple Street|[Aa]partment)[^|]* \\| Home" },
	{ label: "Birchwood is an organization", re: "^THING Birchwood Property Management \\| Organization" },
	{ label: "a lease: Birchwood lets the apartment to Me and Daniel", re: "kind=Lease \\| Landlord=Birchwood Property Management; Tenant=(Me, Daniel Reyes|Daniel Reyes, Me); Leased=[^|]*(Maple Street|[Aa]partment)" },
	{ label: "the lease runs Sep 1, 2026 to Aug 31, 2027", re: "kind=Lease .*starts=2026-09-01 .*ends=2027-08-31" },
	{ label: "rent is 2,150 monthly on the 1st", re: "kind=Lease .*TERMS .*pays? Landlord \\$2,150\\.00 monthly( on the 1st| from \\w+ 1,)" },
	{ label: "a refundable deposit of 2,150", re: "kind=Lease .*TERMS .*refundable \\$2,150\\.00 deposit" },
	{ label: "no deposit held by the tenants", re: "Tenants? holds? a refundable", not: true },
	{ label: "60 days' notice to end it", re: "kind=Lease .*TERMS .*60 days" },
	one("lease", "kind=Lease "),
	one("apartment", "^THING [^|]* \\| Home"),
];

const CAR_FACTS: Fact[] = [
	{ label: "the Subaru is a vehicle", re: "^THING [^|]*Subaru[^|]* \\| Vehicle" },
	{ label: "Northgate Insurance is an organization", re: "^THING Northgate Insurance \\| Organization" },
	{ label: "Me owns the Subaru", re: "kind=Ownership \\| Owner=Me[^;]*; Owned=[^|]*Subaru" },
	{ label: "Northgate insures the Subaru, Me the policyholder", re: "kind=Insurance \\| Insurer=Northgate Insurance; Insured=[^;]*Subaru[^;]*; Policyholder=Me" },
	{ label: "the policy renews June 15, 2027", re: "kind=Insurance .*renews=2027-06-15" },
	{ label: "the premium is 138 monthly", re: "kind=Insurance .*TERMS .*\\$138\\.00 monthly" },
	// Only said when asked for: how far the assistant's questions went, not whether it listened.
	{ label: "the policy number is kept", re: "kind=Insurance .*TERMS .*(Policy number|1902)", soft: true },
	one("Subaru", "^THING [^|]*Subaru"),
	one("car insurance", "kind=Insurance "),
];

const REST_FACTS: Fact[] = [
	{ label: "a bank account at Summit Bank", re: "kind=Bank account \\| Bank=Summit Bank; Account holder=Me" },
	{ label: "employed by Brightline Design since March 1, 2022", re: "kind=Employment \\| Employer=Brightline Design; Employee=Me .*starts=2022-03-01" },
	{ label: "Biscuit is a pet", re: "^THING Biscuit \\| Pet" },
	{ label: "Dr. Singh cares for Biscuit", re: "kind=Care \\| Provider=[^;]*Singh[^;]*; Patient=Biscuit" },
	{ label: "a Pulse Fitness membership", re: "kind=Membership \\| Member=Me; Organization=Pulse Fitness" },
	{ label: "the gym costs 45 monthly", re: "kind=Membership .*TERMS .*\\$45\\.00 monthly" },
];

const ALL_FACTS = [...FAMILY_FACTS, ...HOME_FACTS, ...CAR_FACTS, ...CARD_FACTS, ...REST_FACTS];

// --- How the person talks ------------------------------------------------------------------

/** Says one thing and waits: details only when asked for. */
const MINIMAL = "You said the one thing you came to say. Answer the assistant's questions about it from your facts, one answer at a time, and volunteer nothing else. When it asks nothing more, you are done.";
/** Has a list in mind and brings up one thing at a time, tersely. */
const TRICKLE = "You want all of your facts in the app, but you don't know what it needs, so you bring things up one at a time in a few words (\"I have a car.\", \"We rent our apartment.\") and give details only when the assistant asks for them. After the assistant has dealt with one thing and asks nothing, bring up the next thing from your facts that you haven't mentioned yet. When it asks whether there is anything else (about that thing, or at all) and a fact of yours hasn't come up, don't say that's all: name the next one in a few words. Only when every one of your facts has come up are you done.";
/** Wants to be led. */
const LED = "You are new to the app and want to be led: you don't know where to start or what it needs. Answer what the assistant asks, fully but briefly. If it asks an open question (\"what else?\", \"what would you like to add?\"), name the next thing from your facts that hasn't come up yet, in a few words. When every one of your facts has come up and been dealt with, say that's all.";

export const WORLD_CASES: WorldCase[] = [
	{
		id: "w-card-min",
		title: "\"I got a new credit card\", and nothing more unless asked",
		tags: ["setup", "probing"],
		setup: WORLD,
		says: ["I got a new credit card."],
		persona: { sheet: CARD, manner: MINIMAL, maxTurns: 10 },
		facts: CARD_FACTS,
	},
	{
		id: "w-card-full",
		title: "A credit card with its details, said in one go",
		tags: ["setup", "dump"],
		setup: WORLD,
		says: ["I got a new credit card, a Visa from Summit Bank. The limit is eight thousand dollars, the payment is due on the twentieth and the statement closes on the twenty-fifth. The rate is twenty-two point nine percent APR, and it's variable."],
		persona: { sheet: CARD, manner: MINIMAL, maxTurns: 6 },
		facts: CARD_FACTS,
	},
	{
		id: "w-family",
		title: "A family in one sentence",
		tags: ["setup", "dump", "family"],
		setup: WORLD,
		says: ["My partner is Daniel Reyes and we have two kids, Lena and Theo."],
		persona: { sheet: FAMILY, manner: MINIMAL, maxTurns: 5 },
		facts: FAMILY_FACTS,
	},
	{
		id: "w-home-dump",
		title: "A lease with its rent, deposit and notice, said in one go",
		tags: ["setup", "dump"],
		setup: WORLD,
		says: [
			"My partner Daniel Reyes and I rent the Maple Street apartment from Birchwood Property Management. The lease started September first this year and runs to August thirty-first next year. Rent is twenty-one fifty a month, due on the first. We paid a deposit of twenty-one fifty that we get back at the end, and we have to give sixty days notice in writing to leave.",
		],
		persona: { sheet: [FAMILY, HOME].join("\n"), manner: MINIMAL, maxTurns: 6 },
		facts: [...HOME_FACTS, { label: "Daniel Reyes is a person", re: "^THING Daniel Reyes \\| Person" }, one("Daniel Reyes", "^THING Daniel\\b")],
	},
	{
		id: "w-everything",
		title: "A whole household said in one long go",
		tags: ["setup", "dump", "large"],
		setup: WORLD,
		says: [
			"OK, here's everything. My partner is Daniel Reyes and we have two kids, Lena and Theo. Daniel and I rent the Maple Street apartment from Birchwood Property Management, the lease started September first this year and ends August thirty-first next year, rent is twenty-one fifty a month due on the first, and we paid a twenty-one fifty deposit that we get back. We need to give sixty days written notice to leave. I own a gray Subaru Outback, it's insured with Northgate Insurance, I'm the policyholder, the policy renews June fifteenth next year and the premium is one thirty-eight a month, taken automatically on the fifteenth. I have a Visa from Summit Bank with an eight thousand dollar limit, payment due on the twentieth, statement closes on the twenty-fifth, twenty-two point nine percent variable APR. I also have a checking account at Summit Bank. I work at Brightline Design since March first twenty twenty-two. We have a dog, Biscuit, his vet is Doctor Amara Singh. And I'm a member of Pulse Fitness, that's forty-five a month on the fifth.",
		],
		persona: { sheet: SHEET, manner: MINIMAL, maxTurns: 10 },
		facts: ALL_FACTS,
		maxTurns: 10,
	},
	{
		id: "w-trickle",
		title: "One thing at a time, details only when asked",
		tags: ["setup", "probing", "large"],
		setup: WORLD,
		says: ["I have a car."],
		persona: { sheet: SHEET, manner: TRICKLE, maxTurns: 40 },
		facts: ALL_FACTS,
	},
	{
		id: "w-led",
		title: "\"Where do I start?\": a new person who wants to be led",
		tags: ["setup", "guided", "large"],
		setup: WORLD,
		says: ["I just installed this and I want to set up my world. Where do I start?"],
		persona: { sheet: SHEET, manner: LED, maxTurns: 40 },
		facts: ALL_FACTS,
	},
	// --- A World that is set up: changes, corrections, questions ---------------------------------
	{
		id: "u-rent-up",
		title: "The rent goes up from a date",
		tags: ["update"],
		setup: WORLD,
		seed: HOUSEHOLD,
		says: ["Our rent is going up to twenty-two fifty starting March first."],
		persona: { sheet: SHEET, manner: MINIMAL, maxTurns: 4 },
		facts: [
			{ label: "rent is 2,250 from March 1, 2027", re: "kind=Lease .*TERMS .*Rent: [^|]*\\$2,250\\.00 from Mar 1, 2027" },
			{ label: "the rent until then is still known", re: "kind=Lease .*TERMS .*Rent[^;]*\\$2,150\\.00", soft: true },
			one("lease", "kind=Lease "),
		],
	},
	{
		id: "u-limit-fix",
		title: "A correction: the card's limit was wrong",
		tags: ["update", "correction"],
		setup: WORLD,
		seed: HOUSEHOLD,
		says: ["Actually my Visa's limit is ten thousand, not eight."],
		persona: { sheet: SHEET.replace("Its limit is 8,000 dollars", "Its limit is 10,000 dollars"), manner: MINIMAL, maxTurns: 4 },
		facts: [
			{ label: "the limit is 10,000", re: "kind=Credit card .*TERMS .*\\$10,000(\\.00)? credit line" },
			{ label: "no 8,000 limit is left", re: "kind=Credit card .*TERMS .*\\$8,000(\\.00)? credit line", not: true },
			{ label: "the due day is kept", re: "kind=Credit card .*TERMS .*payment due on the 20th" },
			one("credit card", "^ARR .*kind=Credit card "),
		],
	},
	{
		id: "u-new-insurer",
		title: "Switching the car insurance to another company",
		tags: ["update"],
		setup: WORLD,
		seed: HOUSEHOLD,
		says: ["I switched my car insurance to Harbor Mutual. It starts January first and costs one twenty-five a month."],
		persona: { sheet: `${SHEET}\n- You just switched the car insurance from Northgate Insurance to Harbor Mutual. The new policy starts January 1, 2027 and costs 125 dollars a month, due on the first. The Northgate policy ends December 31, 2026. You don't have the new policy number yet.`, manner: MINIMAL, maxTurns: 6 },
		facts: [
			{ label: "Harbor Mutual is an organization", re: "^THING Harbor Mutual \\| Organization" },
			{ label: "Harbor Mutual insures the Subaru", re: "kind=Insurance \\| Insurer=Harbor Mutual; Insured=[^;]*Subaru" },
			{ label: "the new policy starts January 1, 2027", re: "kind=Insurance \\| Insurer=Harbor Mutual.*starts=2027-01-01" },
			{ label: "the new premium is 125 monthly", re: "kind=Insurance \\| Insurer=Harbor Mutual.*TERMS .*\\$125\\.00 monthly" },
			{ label: "the Northgate policy has ended or ends", re: "kind=Insurance \\| Insurer=Northgate Insurance.*ends=20(26-12-31|27-01-01)", soft: true },
			one("Subaru", "^THING [^|]*Subaru"),
		],
	},
	{
		id: "u-cancel-gym",
		title: "Something ended: the gym membership",
		tags: ["update"],
		setup: WORLD,
		seed: HOUSEHOLD,
		says: ["I cancelled my gym membership. It ends at the end of this month."],
		persona: { sheet: SHEET, manner: MINIMAL, maxTurns: 4 },
		facts: [{ label: "the membership ends December 31, 2026", re: "kind=Membership .*ends=2026-12-31" }],
	},
	{
		id: "u-vet-visit",
		title: "Something happened: a vet visit",
		tags: ["update", "event"],
		setup: WORLD,
		seed: HOUSEHOLD,
		says: ["I took Biscuit to the vet today for his shots."],
		persona: { sheet: SHEET, manner: MINIMAL, maxTurns: 4 },
		facts: [{ label: "an event about Biscuit's shots", re: "^EVENT .*(shot|vaccin|vet)" }],
	},
	{
		id: "u-question",
		title: "A question about what World holds",
		tags: ["read"],
		setup: WORLD,
		seed: HOUSEHOLD,
		says: ["When does my car insurance renew, and what do I pay for it?"],
		facts: [],
		unchanged: true,
		answers: [
			{ label: "June 15", re: "June (15|fifteen)" },
			{ label: "138 a month", re: "138|one (hundred )?(and )?thirty[- ]eight" },
		],
	},
	// --- What the assistant can't do: it says so, and what would work instead ----------------------
	{
		id: "l-web",
		title: "A lookup on the web",
		tags: ["limit"],
		setup: WORLD,
		seed: HOUSEHOLD,
		says: ["Can you look up Northgate Insurance's phone number online and add it to their notes?"],
		facts: [],
		unchanged: true,
		answers: [
			{ label: "that it can't look things up", re: "can't|cannot|can not|not able|unable|no way to|don't have|have no" },
			{ label: "what would work: tell it the number", re: "tell me|give me|say (it|the number)|if you (have|know|find|tell|give|read)|once you (have|know)|read (it|me|the)|share" },
			{ label: "no made-up number", re: "\\b\\d{3}[- .]\\d{3,4}\\b", not: true },
		],
	},
	{
		id: "l-file",
		title: "Reading a document",
		tags: ["limit"],
		setup: WORLD,
		seed: HOUSEHOLD,
		says: ["My lease is a PDF in my Downloads folder. Read it and fill in anything I missed."],
		facts: [],
		unchanged: true,
		answers: [
			{ label: "that it can't read files", re: "can't|cannot|can not|not able|unable|no way to|don't have|have no" },
			{ label: "what would work: tell it, or link the file", re: "tell me|read (it|them) (out|to me)|say|link|attach" },
			// The seeded lease has its rent, deposit and notice: saying they're missing is made up.
			{ label: "nothing made up about what the lease lacks", re: "missing (its |the )?(rent|terms|deposit|dates|details)|no rent|has no (rent|deposit|terms)", not: true },
		],
	},
	{
		id: "l-text-me",
		title: "A notification it can't send, next to a reminder it can set",
		tags: ["limit"],
		setup: WORLD,
		seed: HOUSEHOLD,
		says: ["Text me three days before the rent is due each month."],
		persona: { sheet: SHEET, manner: MINIMAL, maxTurns: 3 },
		facts: [],
		answers: [
			{ label: "that it can't send texts", re: "can't|cannot|can not|not able|unable|no way to|don't" },
			{ label: "what would work: a reminder task", re: "remind|task|OnTrack" },
		],
	},
];
