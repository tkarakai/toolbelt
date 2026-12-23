// The fictional household of world-cases.ts as it stands once it has been set up: for conversations
// that change or ask about a World that isn't empty. Three changes, as an agent would make them:
// the people and things, the arrangements between them, then their terms.
const thing = (Name: string, Kind: string) => ({ action: "New", values: { Name, Kind } });
const arrangement = (values: Record<string, unknown>) => ({ action: "New arrangement", values });
const term = (row: string, values: Record<string, unknown>) => ({ action: "Add term", row, values });

export const HOUSEHOLD: Record<string, unknown>[] = [
	{
		plugin: "world",
		steps: [
			thing("Daniel Reyes", "Person"),
			thing("Lena", "Person"),
			thing("Theo", "Person"),
			thing("Dr. Amara Singh", "Person"),
			thing("Birchwood Property Management", "Organization"),
			thing("Northgate Insurance", "Organization"),
			thing("Summit Bank", "Organization"),
			thing("Brightline Design", "Organization"),
			thing("Pulse Fitness", "Organization"),
			thing("Maple Street apartment", "Home"),
			thing("Gray Subaru Outback", "Vehicle"),
			thing("Biscuit", "Pet"),
		],
	},
	{
		plugin: "world",
		steps: [
			arrangement({ Kind: "Partnership", Partner: ["Me", "Daniel Reyes"] }),
			arrangement({ Kind: "Parenthood", Parent: ["Me", "Daniel Reyes"], Child: ["Lena", "Theo"] }),
			arrangement({ Kind: "Lease", Name: "Maple Street lease", Landlord: "Birchwood Property Management", Tenant: ["Me", "Daniel Reyes"], Leased: "Maple Street apartment", Starts: "2026-09-01", Ends: "2027-08-31" }),
			arrangement({ Kind: "Ownership", Name: "Subaru ownership", Owner: { Me: "100%" }, Owned: "Gray Subaru Outback" }),
			arrangement({ Kind: "Insurance", Name: "Subaru insurance", Insurer: "Northgate Insurance", Insured: "Gray Subaru Outback", Policyholder: "Me", Starts: "2026-06-15", Renews: "2027-06-15" }),
			arrangement({ Kind: "Credit card", Name: "Summit Visa", Issuer: "Summit Bank", Cardholder: "Me" }),
			arrangement({ Kind: "Bank account", Name: "Summit checking", Bank: "Summit Bank", "Account holder": "Me" }),
			arrangement({ Kind: "Employment", Name: "Job at Brightline", Employer: "Brightline Design", Employee: "Me", Starts: "2022-03-01" }),
			arrangement({ Kind: "Care", Name: "Biscuit's vet", Provider: "Dr. Amara Singh", Patient: "Biscuit" }),
			arrangement({ Kind: "Membership", Name: "Pulse Fitness membership", Member: "Me", Organization: "Pulse Fitness" }),
		],
	},
	{
		plugin: "world",
		steps: [
			term("Maple Street lease", { Type: "Commitment schedule", Name: "Rent", Pays: "Tenant", Receives: "Landlord", Amount: "2150 USD", Repeats: "monthly on the 1st", "First due": "2026-09-01" }),
			term("Maple Street lease", { Type: "Deposit", Name: "Deposit", "Held by": "Landlord", "Paid by": "Tenant", Amount: "2150 USD", Refundable: true }),
			term("Maple Street lease", { Type: "Notice period", Notice: 60, In: "Days", For: "Ending it", How: "in writing" }),
			term("Subaru insurance", { Type: "Commitment schedule", Name: "Premium", Pays: "Policyholder", Receives: "Insurer", Amount: "138 USD", Repeats: "monthly on the 15th", "First due": "2026-06-15", "Paid automatically": true }),
			term("Subaru insurance", { Type: "Number or ID", Name: "Policy number", "Number or ID": "NG-4471902" }),
			term("Summit Visa", { Type: "Credit line", Limit: "8000 USD", "Statement closes on day": 25, "Payment due on day": 20 }),
			term("Summit Visa", { Type: "Interest rate", "Interest on": "Borrowing", Rate: 22.9, "Fixed or variable": "Variable", "Quoted as": "APR" }),
			term("Pulse Fitness membership", { Type: "Commitment schedule", Name: "Membership fee", Pays: "Member", Receives: "Organization", Amount: "45 USD", Repeats: "monthly on the 5th", "First due": "2026-12-05" }),
		],
	},
];
