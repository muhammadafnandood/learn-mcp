export interface SamplePolicyDoc {
	documentId: string;
	title: string;
	content: string;
}

export const ALPHA_POLICIES: SamplePolicyDoc[] = [
	{
		documentId: "discounts.md",
		title: "Alpha Wholesale Discount Policy",
		content: [
			"# Alpha Wholesale Discount Policy",
			"1. Standard sales reps may offer up to 10% discount on orders above PKR 50,000 without manager sign-off.",
			"2. New customers qualify for a 5% introductory rebate on their first order only.",
			"3. Any discount above 10% requires written approval from the Regional Sales Manager.",
		].join("\n"),
	},
	{
		documentId: "returns.md",
		title: "Alpha Returns and Refunds Policy",
		content: [
			"# Alpha Returns and Refunds Policy",
			"1. Unopened items in original sealed packaging may be returned within 14 days of delivery with an invoice.",
			"2. Opened food or dairy cartons cannot be returned unless spoiled or damaged in transit.",
			"3. Damaged-in-transit claims must include photos within 48 hours of delivery.",
		].join("\n"),
	},
	{
		documentId: "credit.md",
		title: "Alpha Credit Terms Policy",
		content: [
			"# Alpha Credit Terms Policy",
			"1. Approved wholesale buyers receive Net-15 credit terms up to PKR 500,000.",
			"2. Accounts with an overdue invoice past 30 days are placed on cash-on-delivery (COD) hold.",
		].join("\n"),
	},
];

export const BETA_POLICIES: SamplePolicyDoc[] = [
	{
		documentId: "discounts.md",
		title: "Beta Enterprise Discount Policy",
		content: [
			"# Beta Enterprise Discount Policy",
			"1. Standard sales reps may offer up to 5% discount on orders above PKR 100,000 without manager sign-off.",
			"2. New enterprise accounts receive 0% automatic rebate; custom pricing requires Finance Director approval.",
			"3. Any discount above 5% requires written approval from the Finance Director.",
		].join("\n"),
	},
	{
		documentId: "returns.md",
		title: "Beta Enterprise Returns Policy",
		content: [
			"# Beta Enterprise Returns Policy",
			"1. Unopened items in original sealed packaging may be returned within 7 days of delivery with an invoice.",
			"2. Opened items are strictly non-returnable unless a factory recall is active.",
		].join("\n"),
	},
	{
		documentId: "credit.md",
		title: "Beta Enterprise Credit Terms Policy",
		content: [
			"# Beta Enterprise Credit Terms Policy",
			"1. Approved enterprise buyers receive Net-30 credit terms up to PKR 2,000,000.",
			"2. Late invoices incur a 1.5% monthly service fee after 30 days.",
		].join("\n"),
	},
];
