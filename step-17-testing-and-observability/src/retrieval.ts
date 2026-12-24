import type { Client } from "pg";
import { z } from "zod";
import {
	type AiBindingEnv,
	embedTexts,
	formatVectorLiteral,
	POLICY_SIMILARITY_THRESHOLD,
	PRODUCT_SIMILARITY_THRESHOLD,
	splitPolicyRules,
} from "./embeddings.ts";
import { ToolInputError } from "./sales.ts";

export const SearchSalesPolicyInputSchema = z.object({
	query: z
		.string()
		.trim()
		.min(2, "Provide at least 2 characters for the policy question.")
		.max(500)
		.describe(
			"Natural-language question about company sales policies (discounts, returns, credit terms, approvals).",
		),
	limit: z
		.number()
		.int()
		.min(1)
		.max(5)
		.default(3)
		.describe("Maximum number of policy passages to return (1-5, default 3)."),
});

export const FindProductsInputSchema = z.object({
	query: z
		.string()
		.trim()
		.min(2, "Provide at least 2 characters describing what you are looking for.")
		.max(500)
		.describe(
			"Natural-language description or product code (e.g. 'dairy that needs cold storage after opening' or 'biryani rice').",
		),
	limit: z
		.number()
		.int()
		.min(1)
		.max(10)
		.default(5)
		.describe("Maximum number of matching products to return (1-10, default 5)."),
});

export const AddPolicyDocumentInputSchema = z.object({
	documentId: z
		.string()
		.trim()
		.regex(
			/^[a-z0-9][a-z0-9._-]{1,62}$/,
			"Use 2-63 lowercase letters, digits, dots, dashes, or underscores (e.g. 'discounts.md').",
		)
		.describe("Document identifier within your company (e.g. 'discounts.md', 'returns.md')."),
	title: z
		.string()
		.trim()
		.min(2)
		.max(120)
		.describe("Human-readable title for the policy document."),
	content: z
		.string()
		.trim()
		.min(5)
		.max(16_000, "Policy document must be 16,000 characters or fewer.")
		.describe("Policy rules, one rule per line (headings starting with `#` are skipped)."),
});

export interface PolicyMatch {
	documentId: string;
	title: string;
	lineNo: number;
	content: string;
	similarity: number;
}

export interface SearchPolicyResult {
	query: string;
	abstained: boolean;
	threshold: number;
	message: string;
	matches: PolicyMatch[];
}

export interface ProductMatch {
	productId: string;
	name: string;
	description: string;
	catalogPricePkr: number;
	similarity: number;
}

export interface FindProductsResult {
	query: string;
	abstained: boolean;
	threshold: number;
	message: string;
	products: ProductMatch[];
}

export interface UpsertedPolicyDocument {
	documentId: string;
	title: string;
	passageCount: number;
}

/**
 * Search the signed-in company's policy passages by cosine similarity.
 * Fails closed under forced RLS AND explicit `org_id = $1`, and abstains below
 * `threshold` so the model does not present the closest wrong rule.
 */
export async function searchSalesPolicy(
	client: Client,
	orgId: string,
	query: string,
	queryVector: number[],
	options?: { limit?: number; threshold?: number },
): Promise<SearchPolicyResult> {
	const limit = options?.limit ?? 3;
	const threshold = options?.threshold ?? POLICY_SIMILARITY_THRESHOLD;
	const vecLiteral = formatVectorLiteral(queryVector);

	const result = await client.query<{
		document_id: string;
		title: string;
		line_no: number;
		content: string;
		distance: number;
	}>(
		`SELECT p.document_id, d.title, p.line_no, p.content,
		        (p.embedding <=> $2::vector(1024))::float8 AS distance
		 FROM public.policy_passages AS p
		 INNER JOIN public.policy_documents AS d
		   ON d.org_id = p.org_id AND d.document_id = p.document_id
		 WHERE p.org_id = $1
		 ORDER BY p.embedding <=> $2::vector(1024) ASC
		 LIMIT $3`,
		[orgId, vecLiteral, limit],
	);

	const matches: PolicyMatch[] = [];
	for (const row of result.rows) {
		const similarity = Number((1 - Number(row.distance)).toFixed(4));
		if (similarity >= threshold) {
			matches.push({
				documentId: row.document_id,
				title: row.title,
				lineNo: Number(row.line_no),
				content: row.content,
				similarity,
			});
		}
	}

	if (matches.length === 0) {
		return {
			query,
			abstained: true,
			threshold,
			message:
				"No company policy passage matched closely enough. Tell the user plainly that your company's sales policies do not cover this question and suggest checking with a manager.",
			matches: [],
		};
	}

	return {
		query,
		abstained: false,
		threshold,
		message: `Found ${matches.length} relevant policy passage(s). Cite each documentId and lineNo you use.`,
		matches,
	};
}

/**
 * Search the signed-in company's product descriptions by semantic similarity,
 * with exact SKU/name keyword matching included only when helpful.
 */
export async function findProductsByMeaning(
	client: Client,
	orgId: string,
	query: string,
	queryVector: number[],
	options?: { limit?: number; threshold?: number; hybrid?: boolean },
): Promise<FindProductsResult> {
	const limit = options?.limit ?? 5;
	const threshold = options?.threshold ?? PRODUCT_SIMILARITY_THRESHOLD;
	const vecLiteral = formatVectorLiteral(queryVector);
	const useHybrid = options?.hybrid ?? true;

	const result = await client.query<{
		product_id: string;
		name: string;
		description: string | null;
		catalog_price: string | number;
		distance: number;
		exact_code_hit: boolean;
	}>(
		`SELECT p.product_id, p.name, p.description, p.catalog_price::float8 AS catalog_price,
		        (p.description_embedding <=> $2::vector(1024))::float8 AS distance,
		        (
		          $4::boolean = true AND (
		            lower(p.product_id) = lower($5)
		            OR strpos(lower($5), lower(p.product_id)) > 0
		            OR to_tsvector('simple', p.product_id || ' ' || p.name || ' ' || COALESCE(p.description, ''))
		               @@ websearch_to_tsquery('simple', $5)
		          )
		        ) AS exact_code_hit
		 FROM public.products AS p
		 WHERE p.org_id = $1
		   AND p.description_embedding IS NOT NULL
		 ORDER BY
		   CASE
		     WHEN $4::boolean = true AND (
		       lower(p.product_id) = lower($5)
		       OR strpos(lower($5), lower(p.product_id)) > 0
		     ) THEN -1.0
		     ELSE (p.description_embedding <=> $2::vector(1024))::float8
		   END ASC
		 LIMIT $3`,
		[orgId, vecLiteral, limit, useHybrid, query],
	);

	const products: ProductMatch[] = [];
	for (const row of result.rows) {
		const rawSim = Number((1 - Number(row.distance)).toFixed(4));
		const similarity = row.exact_code_hit ? Math.max(rawSim, threshold) : rawSim;
		if (similarity >= threshold || row.exact_code_hit) {
			products.push({
				productId: row.product_id,
				name: row.name,
				description: row.description ?? row.name,
				catalogPricePkr: Number(row.catalog_price),
				similarity,
			});
		}
	}

	if (products.length === 0) {
		return {
			query,
			abstained: true,
			threshold,
			message: "No products in your company's catalog matched that description closely enough.",
			products: [],
		};
	}

	return {
		query,
		abstained: false,
		threshold,
		message: `Found ${products.length} matching product(s). Cite productId and name when answering.`,
		products,
	};
}

/**
 * Split a policy document into one passage per rule, embed through `AI`, and
 * replace the previous version of that document for the caller's company in one transaction.
 */
export async function upsertPolicyDocument(
	client: Client,
	orgId: string,
	updatedBy: string,
	input: z.infer<typeof AddPolicyDocumentInputSchema>,
	aiEnv: AiBindingEnv,
): Promise<UpsertedPolicyDocument> {
	const passages = splitPolicyRules(input.content);
	if (passages.length === 0) {
		throw new ToolInputError(
			"Policy document has no non-empty rule lines (headings alone cannot be indexed).",
		);
	}
	if (passages.length > 200) {
		throw new ToolInputError(
			`Policy document has ${passages.length} rules; maximum allowed per document is 200.`,
		);
	}

	const vectors = await embedTexts(
		passages.map((p) => p.content),
		aiEnv,
	);

	await client.query(
		`INSERT INTO public.policy_documents (org_id, document_id, title, updated_by, updated_at)
		 VALUES ($1, $2, $3, $4, now())
		 ON CONFLICT (org_id, document_id) DO UPDATE SET
			title = EXCLUDED.title,
			updated_by = EXCLUDED.updated_by,
			updated_at = now()`,
		[orgId, input.documentId, input.title, updatedBy],
	);

	await client.query(
		`DELETE FROM public.policy_passages
		 WHERE org_id = $1 AND document_id = $2`,
		[orgId, input.documentId],
	);

	for (let i = 0; i < passages.length; i += 1) {
		const passage = passages[i];
		const vector = vectors[i];
		if (!passage || !vector) continue;
		await client.query(
			`INSERT INTO public.policy_passages (org_id, document_id, line_no, content, embedding)
			 VALUES ($1, $2, $3, $4, $5::vector(1024))`,
			[orgId, input.documentId, passage.lineNo, passage.content, formatVectorLiteral(vector)],
		);
	}

	return {
		documentId: input.documentId,
		title: input.title,
		passageCount: passages.length,
	};
}
