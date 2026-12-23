export const EMBEDDING_DIMENSIONS = 1024;
export const BGE_M3_MODEL = "@cf/baai/bge-m3";
export const POLICY_SIMILARITY_THRESHOLD = 0.42;
export const PRODUCT_SIMILARITY_THRESHOLD = 0.35;

export interface AiBindingEnv {
	AI?: Ai;
	USE_TEST_EMBEDDER?: string;
}

export class EmbeddingError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "EmbeddingError";
	}
}

export function assertVector1024(vec: unknown): number[] {
	if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIMENSIONS) {
		const actual = Array.isArray(vec) ? vec.length : typeof vec;
		throw new EmbeddingError(
			`Expected ${EMBEDDING_DIMENSIONS}-dimension embedding vector, got ${String(actual)}.`,
		);
	}
	for (let i = 0; i < vec.length; i += 1) {
		const val = vec[i];
		if (typeof val !== "number" || !Number.isFinite(val)) {
			throw new EmbeddingError(`Invalid non-finite embedding value at index ${i}.`);
		}
	}
	return vec as number[];
}

export function formatVectorLiteral(vec: number[]): string {
	const checked = assertVector1024(vec);
	return `[${checked.map((v) => Number(v.toFixed(6))).join(",")}]`;
}

export function cosineSimilarity(a: number[], b: number[]): number {
	assertVector1024(a);
	assertVector1024(b);
	let dot = 0;
	let normA = 0;
	let normB = 0;
	for (let i = 0; i < EMBEDDING_DIMENSIONS; i += 1) {
		const av = a[i] ?? 0;
		const bv = b[i] ?? 0;
		dot += av * bv;
		normA += av * av;
		normB += bv * bv;
	}
	const denom = Math.sqrt(normA) * Math.sqrt(normB);
	return denom === 0 ? 0 : dot / denom;
}

// Concept synonyms mapped into shared semantic buckets so the deterministic test
// embedder handles paraphrases offline in unit tests and CI without network calls.
const CONCEPT_GROUPS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
	[
		"discount",
		[
			"discount",
			"discounts",
			"rebate",
			"off",
			"percent",
			"percentage",
			"markdown",
			"promo",
			"promotion",
			"new",
			"first",
			"bulk",
			"volume",
			"approval",
			"manager",
			"threshold",
		],
	],
	[
		"returns",
		[
			"return",
			"returns",
			"refund",
			"refunds",
			"exchange",
			"opened",
			"open",
			"unopened",
			"damaged",
			"broken",
			"defective",
			"spoiled",
			"claim",
			"receipt",
			"seal",
			"sealed",
		],
	],
	[
		"credit",
		[
			"credit",
			"terms",
			"payment",
			"invoice",
			"net",
			"overdue",
			"late",
			"limit",
			"advance",
			"cash",
			"cod",
			"billing",
			"due",
		],
	],
	[
		"cold_dairy",
		[
			"milk",
			"dairy",
			"cream",
			"uht",
			"cold",
			"chilled",
			"refrigerated",
			"fridge",
			"storage",
			"carton",
			"cartons",
		],
	],
	["rice", ["rice", "basmati", "biryani", "grain", "sack", "25kg"]],
	["oil_ghee", ["oil", "cooking", "frying", "ghee", "banaspati", "mithai", "kitchen"]],
	["flour", ["flour", "atta", "chakki", "wheat", "roti", "chapati", "bakery", "dough"]],
	["tea", ["tea", "chai", "black", "leaf", "beverage", "beverages", "drink"]],
	["sugar", ["sugar", "sweet", "cane", "refined", "50kg"]],
	["salt", ["salt", "pink", "himalayan", "seasoning", "10kg"]],
];

const STOP_WORDS = new Set([
	"a",
	"an",
	"the",
	"is",
	"are",
	"was",
	"were",
	"be",
	"to",
	"of",
	"and",
	"or",
	"in",
	"on",
	"for",
	"with",
	"by",
	"at",
	"as",
	"if",
	"can",
	"i",
	"we",
	"our",
	"my",
	"do",
	"does",
	"what",
	"whats",
	"how",
	"when",
	"anything",
	"something",
	"sell",
	"give",
	"keep",
	"keeping",
	"items",
	"item",
	"rule",
	"rules",
	"policy",
	"policies",
]);

function fnv1a(input: string, seed = 2166136261): number {
	let hash = seed >>> 0;
	for (let i = 0; i < input.length; i += 1) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 16777619) >>> 0;
	}
	return hash;
}

/**
 * Deterministic 1,024-dim unit vector for offline unit tests and CI.
 * Maps concept groups and hashed tokens into fixed dimensions so paraphrases
 * share high cosine similarity while unrelated off-topic questions stay low.
 */
export function deterministicTestEmbed(text: string): number[] {
	const vec = Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0);
	const tokens = text
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, " ")
		.trim()
		.split(/\s+/)
		.filter((t) => t.length > 0 && !STOP_WORDS.has(t));

	if (tokens.length === 0) {
		vec[0] = 1;
		return vec;
	}

	const addFeature = (feature: string, weight: number) => {
		const idx = fnv1a(feature) % EMBEDDING_DIMENSIONS;
		const sign = (fnv1a(feature, 0x9e3779b9) & 1) === 0 ? 1 : -1;
		vec[idx] = (vec[idx] ?? 0) + sign * weight;
	};

	const tokenSet = new Set(tokens);
	for (const token of tokens) {
		addFeature(`tok:${token}`, 1.0);
		if (token.length >= 4) {
			for (let i = 0; i <= token.length - 3; i += 1) {
				addFeature(`tri:${token.slice(i, i + 3)}`, 0.25);
			}
		}
	}

	for (const [concept, keywords] of CONCEPT_GROUPS) {
		let hits = 0;
		for (const kw of keywords) {
			if (tokenSet.has(kw)) hits += 1;
		}
		if (hits > 0) {
			// Spread concept signal across 8 deterministic slots so it dominates over noise
			// without colliding with unrelated concepts.
			const boost = 2.4 * Math.min(hits, 3);
			for (let slot = 0; slot < 8; slot += 1) {
				addFeature(`concept:${concept}:${slot}`, boost);
			}
		}
	}

	let norm = 0;
	for (let i = 0; i < EMBEDDING_DIMENSIONS; i += 1) {
		const v = vec[i] ?? 0;
		norm += v * v;
	}
	const mag = Math.sqrt(norm) || 1;
	for (let i = 0; i < EMBEDDING_DIMENSIONS; i += 1) {
		vec[i] = (vec[i] ?? 0) / mag;
	}
	return assertVector1024(vec);
}

function shouldUseTestEmbedder(env?: AiBindingEnv): boolean {
	if (env?.USE_TEST_EMBEDDER === "1") return true;
	if (typeof process !== "undefined" && process.env?.USE_TEST_EMBEDDER === "1") return true;
	return false;
}

/**
 * Embed one or more texts using `@cf/baai/bge-m3` via Workers AI (1,024 dims),
 * or the deterministic test embedder when `USE_TEST_EMBEDDER=1`.
 * Both passages and search queries MUST call this same function/model.
 */
export async function embedTexts(texts: string[], env?: AiBindingEnv): Promise<number[][]> {
	if (texts.length === 0) return [];
	if (shouldUseTestEmbedder(env)) {
		return texts.map((t) => deterministicTestEmbed(t));
	}
	if (!env?.AI) {
		throw new EmbeddingError(
			"Workers AI binding `AI` is missing. Add `AI: bindings.ai()` to cloudflare.config.ts or set USE_TEST_EMBEDDER=1 for offline tests.",
		);
	}

	const response = (await env.AI.run(BGE_M3_MODEL, { text: texts })) as {
		data?: unknown;
	};
	const vectors = response?.data;
	if (!Array.isArray(vectors) || vectors.length !== texts.length) {
		throw new EmbeddingError(
			`Workers AI ${BGE_M3_MODEL} returned ${Array.isArray(vectors) ? vectors.length : 0} vectors for ${texts.length} inputs.`,
		);
	}
	return vectors.map((v) => assertVector1024(v));
}

export async function embedOne(text: string, env?: AiBindingEnv): Promise<number[]> {
	const [vec] = await embedTexts([text], env);
	if (!vec) {
		throw new EmbeddingError("Failed to generate embedding vector.");
	}
	return vec;
}

export interface PolicyPassageInput {
	lineNo: number;
	content: string;
}

/**
 * Split a policy document into one passage per rule, keeping the 1-based line
 * number so every search result can cite the exact document and line.
 */
export function splitPolicyRules(rawContent: string): PolicyPassageInput[] {
	const lines = rawContent.split(/\r?\n/);
	const passages: PolicyPassageInput[] = [];
	for (let i = 0; i < lines.length; i += 1) {
		const trimmed = lines[i]?.trim() ?? "";
		if (!trimmed) continue;
		// Skip markdown headings (`# ...`) so only actionable rules become citable passages.
		if (/^#{1,6}\s+/.test(trimmed)) continue;
		passages.push({
			lineNo: i + 1,
			content: trimmed,
		});
	}
	return passages;
}
