import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	assertVector1024,
	BGE_M3_MODEL,
	deterministicTestEmbed,
	formatVectorLiteral,
	type AiBindingEnv,
} from "../src/embeddings.ts";
import { upsertPolicyDocument } from "../src/retrieval.ts";
import { createManagedClient, loadDevVars } from "./env.ts";
import { ALPHA_POLICIES, BETA_POLICIES } from "./policies.ts";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);

/**
 * Call Cloudflare Workers AI REST API from a local CLI script using
 * `WORKERS_AI_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` (never `CLOUDFLARE_API_TOKEN`
 * so `cf deploy` keeps using the CLI login), or fall back to `deterministicTestEmbed`
 * when `USE_TEST_EMBEDDER=1`.
 */
export async function embedWithCliOrTest(texts: string[]): Promise<number[][]> {
	if (texts.length === 0) return [];
	if (process.env.USE_TEST_EMBEDDER === "1") {
		return texts.map((t) => deterministicTestEmbed(t));
	}

	const token = process.env.WORKERS_AI_API_TOKEN?.trim();
	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
	if (!token || !accountId) {
		throw new Error(
			"Set WORKERS_AI_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in .dev.vars (or USE_TEST_EMBEDDER=1 for offline deterministic embeddings).",
		);
	}

	const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${BGE_M3_MODEL}`;
	const res = await fetch(url, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({ text: texts }),
	});
	const body = (await res.json()) as {
		success?: boolean;
		result?: { data?: unknown };
		errors?: Array<{ message?: string }>;
	};
	if (!res.ok || !body.success) {
		const msg =
			body.errors
				?.map((e) => e.message)
				.filter(Boolean)
				.join("; ") || res.statusText;
		throw new Error(`Workers AI REST call failed (${res.status}): ${msg}`);
	}
	const vectors = body.result?.data;
	if (!Array.isArray(vectors) || vectors.length !== texts.length) {
		throw new Error(`Expected ${texts.length} vectors from ${BGE_M3_MODEL}.`);
	}
	return vectors.map((v) => assertVector1024(v));
}

function makeCliAiEnv(): AiBindingEnv {
	if (process.env.USE_TEST_EMBEDDER === "1") {
		return { USE_TEST_EMBEDDER: "1" };
	}
	return {
		AI: {
			run: async (_model: string, input: { text: string[] }) => {
				const data = await embedWithCliOrTest(input.text);
				return { data };
			},
		} as unknown as Ai,
	};
}

function parseArg(argv: string[], flag: string): string | undefined {
	for (let i = 0; i < argv.length; i += 1) {
		if (argv[i] === flag && argv[i + 1]) return argv[i + 1];
		if (argv[i]?.startsWith(`${flag}=`)) return argv[i]!.slice(flag.length + 1);
	}
	return undefined;
}

export async function embedOrgPoliciesAndProducts(options: {
	dsn: string;
	orgId: string;
	profile: "alpha" | "beta";
	productsOnly?: boolean;
}): Promise<{ policies: number; passages: number; products: number }> {
	const client = createManagedClient(options.dsn);
	await client.connect();
	try {
		await client.query("BEGIN");
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [options.orgId]);

		let policies = 0;
		let passages = 0;
		const aiEnv = makeCliAiEnv();

		if (!options.productsOnly) {
			const docs = options.profile === "beta" ? BETA_POLICIES : ALPHA_POLICIES;
			for (const doc of docs) {
				const saved = await upsertPolicyDocument(client, options.orgId, "cli:embed", doc, aiEnv);
				policies += 1;
				passages += saved.passageCount;
			}
		}

		const prodRes = await client.query<{
			product_id: string;
			name: string;
			description: string | null;
		}>(
			`SELECT product_id, name, description
			 FROM public.products
			 WHERE org_id = $1
			 ORDER BY product_id ASC`,
			[options.orgId],
		);

		let products = 0;
		if (prodRes.rows.length > 0) {
			const texts = prodRes.rows.map(
				(r) => `${r.product_id} ${r.name}: ${r.description ?? r.name}`,
			);
			const vectors = await embedWithCliOrTest(texts);
			for (let i = 0; i < prodRes.rows.length; i += 1) {
				const row = prodRes.rows[i];
				const vec = vectors[i];
				if (!row || !vec) continue;
				await client.query(
					`UPDATE public.products
					 SET description_embedding = $3::vector(1024)
					 WHERE org_id = $1 AND product_id = $2`,
					[options.orgId, row.product_id, formatVectorLiteral(vec)],
				);
				products += 1;
			}
		}

		await client.query("COMMIT");
		return { policies, passages, products };
	} catch (err) {
		await client.query("ROLLBACK").catch(() => {});
		throw err;
	} finally {
		await client.end();
	}
}

async function main(): Promise<void> {
	loadDevVars(STEP_ROOT);
	const argv = process.argv.slice(2);
	const orgId = parseArg(argv, "--org")?.trim();
	const profileArg = parseArg(argv, "--profile")?.trim();
	const profile = profileArg === "beta" ? "beta" : "alpha";
	const useDedicated = argv.includes("--dedicated");
	const productsOnly = argv.includes("--products-only");

	const dsn = (
		useDedicated ? process.env.DEDICATED_DATABASE_URL : process.env.DATABASE_URL
	)?.trim();
	if (!dsn) {
		throw new Error(useDedicated ? "Missing DEDICATED_DATABASE_URL." : "Missing DATABASE_URL.");
	}
	if (!orgId) {
		throw new Error(
			"Usage: npm run embed -- --org <orgId> [--profile alpha|beta] [--dedicated] [--products-only]",
		);
	}

	const summary = await embedOrgPoliciesAndProducts({
		dsn,
		orgId,
		profile,
		productsOnly,
	});
	console.log(`Embedded for org ${orgId} (${profile}):`, summary);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main().catch((err: unknown) => {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	});
}
