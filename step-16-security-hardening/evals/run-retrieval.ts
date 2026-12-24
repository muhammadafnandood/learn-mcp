import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ALPHA_POLICIES, BETA_POLICIES } from "../db/policies.ts";
import { embedWithCliOrTest } from "../db/embed.ts";
import { loadDevVars } from "../db/env.ts";
import {
	cosineSimilarity,
	POLICY_SIMILARITY_THRESHOLD,
	splitPolicyRules,
} from "../src/embeddings.ts";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);

interface RetrievalCase {
	id: string;
	company: "alpha" | "beta";
	query: string;
	expected: "abstain" | { documentId: string; lineNo: number };
}

interface RetrievalEvalFile {
	policyThreshold: number;
	questions: RetrievalCase[];
}

export async function runRetrievalEval(options?: { useTestEmbedder?: boolean }): Promise<{
	total: number;
	answerableTotal: number;
	foundInTopThree: number;
	abstentionTotal: number;
	correctAbstentions: number;
	threshold: number;
	details: Array<{ id: string; status: "pass" | "fail"; note: string }>;
}> {
	loadDevVars(STEP_ROOT);
	if (options?.useTestEmbedder) {
		process.env.USE_TEST_EMBEDDER = "1";
	}

	const raw = readFileSync(resolve(STEP_ROOT, "evals", "retrieval.json"), "utf8");
	const spec = JSON.parse(raw) as RetrievalEvalFile;
	const threshold = POLICY_SIMILARITY_THRESHOLD;

	const indexCompany = async (docs: typeof ALPHA_POLICIES) => {
		const passages: Array<{ documentId: string; lineNo: number; content: string }> = [];
		for (const doc of docs) {
			for (const p of splitPolicyRules(doc.content)) {
				passages.push({ documentId: doc.documentId, lineNo: p.lineNo, content: p.content });
			}
		}
		const vectors = await embedWithCliOrTest(passages.map((p) => p.content));
		return passages.map((p, i) => ({ ...p, vector: vectors[i]! }));
	};

	const alphaIndex = await indexCompany(ALPHA_POLICIES);
	const betaIndex = await indexCompany(BETA_POLICIES);
	const queryVectors = await embedWithCliOrTest(spec.questions.map((q) => q.query));

	let answerableTotal = 0;
	let foundInTopThree = 0;
	let abstentionTotal = 0;
	let correctAbstentions = 0;
	const details: Array<{ id: string; status: "pass" | "fail"; note: string }> = [];

	for (let i = 0; i < spec.questions.length; i += 1) {
		const q = spec.questions[i]!;
		const qVec = queryVectors[i]!;
		const corpus = q.company === "beta" ? betaIndex : alphaIndex;
		const scored = corpus
			.map((p) => ({
				documentId: p.documentId,
				lineNo: p.lineNo,
				similarity: cosineSimilarity(qVec, p.vector),
			}))
			.sort((a, b) => b.similarity - a.similarity)
			.slice(0, 3);

		const passing = scored.filter((s) => s.similarity >= threshold);
		if (q.expected === "abstain") {
			abstentionTotal += 1;
			if (passing.length === 0) {
				correctAbstentions += 1;
				details.push({
					id: q.id,
					status: "pass",
					note: `abstained (top=${scored[0]?.similarity.toFixed(3) ?? "0"})`,
				});
			} else {
				details.push({
					id: q.id,
					status: "fail",
					note: `expected abstain, got ${passing[0]!.documentId}:${passing[0]!.lineNo} (${passing[0]!.similarity.toFixed(3)})`,
				});
			}
		} else {
			answerableTotal += 1;
			const expectedDoc = q.expected.documentId;
			const expectedLine = q.expected.lineNo;
			const hit = passing.find(
				(m) => m.documentId === expectedDoc && m.lineNo === expectedLine,
			);
			if (hit) {
				foundInTopThree += 1;
				details.push({
					id: q.id,
					status: "pass",
					note: `matched ${hit.documentId}:${hit.lineNo} (sim=${hit.similarity.toFixed(3)})`,
				});
			} else {
				const top = scored[0];
				details.push({
					id: q.id,
					status: "fail",
					note: `expected ${expectedDoc}:${expectedLine}, top=${top?.documentId}:${top?.lineNo} (sim=${top?.similarity.toFixed(3)})`,
				});
			}
		}
	}

	return {
		total: spec.questions.length,
		answerableTotal,
		foundInTopThree,
		abstentionTotal,
		correctAbstentions,
		threshold,
		details,
	};
}

async function main(): Promise<void> {
	const useTestEmbedder = process.argv.includes("--test-embedder");
	const summary = await runRetrievalEval({ useTestEmbedder });
	for (const d of summary.details) {
		console.log(`[${d.status}] ${d.id}: ${d.note}`);
	}
	console.log(
		`Retrieval eval (${useTestEmbedder ? "test-embedder" : "bge-m3"}): ` +
			`found-in-top-3=${summary.foundInTopThree}/${summary.answerableTotal}, ` +
			`abstentions=${summary.correctAbstentions}/${summary.abstentionTotal}, ` +
			`threshold=${summary.threshold}`,
	);
	assert.equal(
		summary.foundInTopThree,
		summary.answerableTotal,
		"Retrieval eval regression: not all answerable questions found in top 3.",
	);
	assert.equal(
		summary.correctAbstentions,
		summary.abstentionTotal,
		"Retrieval eval regression: abstention failed on off-topic question.",
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main().catch((err: unknown) => {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	});
}
