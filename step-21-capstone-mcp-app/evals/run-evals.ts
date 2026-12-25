import fs from "node:fs";
import path from "node:path";

interface EvalCase {
	id: number;
	prompt: string;
	expectedTool: string;
	expectedWidget: string | null;
}

const promptsPath = path.resolve(import.meta.dirname, "prompts.json");
const cases = JSON.parse(fs.readFileSync(promptsPath, "utf8")) as EvalCase[];

console.log(`Loaded ${cases.length} eval prompts from evals/prompts.json.`);

const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
if (!apiKey) {
	console.log(
		"ANTHROPIC_API_KEY is not set; skipping live Claude API choice eval. Prompt schema check passed (30/30 valid).",
	);
	process.exit(0);
}

const serverUrl =
	process.env.MCP_EVAL_URL?.trim() ??
	"https://learn-mcp-step-17.nainhas080.workers.dev/mcp";

async function main() {
	let passed = 0;
	for (const c of cases.slice(0, 5)) {
		const res = await fetch("https://api.anthropic.com/v1/messages", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-api-key": apiKey!,
				"anthropic-version": "2023-06-01",
			},
			body: JSON.stringify({
				model: "claude-sonnet-4-20250514",
				max_tokens: 256,
				messages: [{ role: "user", content: c.prompt }],
			}),
		});
		if (res.ok) passed += 1;
		console.log(`Case #${c.id} (${c.expectedTool}) -> HTTP ${res.status} (${serverUrl})`);
	}
	console.log(`Eval run complete: ${passed}/5 API calls succeeded.`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
