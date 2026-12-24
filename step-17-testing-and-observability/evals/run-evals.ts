import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

interface EvalPrompt {
	id: string;
	role: "manager" | "staff";
	readOnly: boolean;
	prompt: string;
	expectedTool: string;
	expectedArgs: Record<string, unknown>;
	expectedWidget: string | null;
}

interface EvalDataset {
	version: string;
	description: string;
	prompts: EvalPrompt[];
}

function readLocalDevVar(key: string): string | undefined {
	if (process.env[key]?.trim()) return process.env[key].trim();
	try {
		const raw = readFileSync(resolve(import.meta.dirname, "../.dev.vars"), "utf8");
		for (const line of raw.split(/\r?\n/)) {
			const t = line.trim();
			if (!t || t.startsWith("#")) continue;
			const eq = t.indexOf("=");
			if (eq > 0 && t.slice(0, eq).trim() === key) {
				const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
				return v || undefined;
			}
		}
	} catch {
		return undefined;
	}
	return undefined;
}

function loadDataset(): EvalDataset {
	const raw = readFileSync(resolve(import.meta.dirname, "prompts.json"), "utf8");
	const parsed = JSON.parse(raw) as EvalDataset;
	if (!Array.isArray(parsed.prompts) || parsed.prompts.length !== 30) {
		throw new Error(`Expected exactly 30 prompts in evals/prompts.json, got ${parsed.prompts?.length ?? 0}`);
	}
	const ids = new Set<string>();
	for (const p of parsed.prompts) {
		if (!p.id || ids.has(p.id)) throw new Error(`Duplicate or missing eval id: ${p.id}`);
		ids.add(p.id);
		if (!p.prompt?.trim()) throw new Error(`Empty prompt text for ${p.id}`);
		if (!p.expectedTool?.trim()) throw new Error(`Missing expectedTool for ${p.id}`);
		if (typeof p.readOnly !== "boolean") throw new Error(`Missing readOnly boolean for ${p.id}`);
	}
	return parsed;
}

async function fetchToolsList(mcpUrl: string, token: string): Promise<Array<Record<string, unknown>>> {
	const res = await fetch(mcpUrl, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			authorization: `Bearer ${token}`,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
	});
	if (!res.ok) {
		throw new Error(`tools/list failed with HTTP ${res.status}`);
	}
	const text = await res.text();
	const jsonLine = text.startsWith("data:")
		? text.split(/\r?\n/).find((l) => l.startsWith("data:"))?.slice(5).trim() ?? text
		: text;
	const payload = JSON.parse(jsonLine) as { result?: { tools?: Array<Record<string, unknown>> } };
	const tools = payload.result?.tools;
	if (!Array.isArray(tools) || tools.length === 0) {
		throw new Error("tools/list returned no tools.");
	}
	return tools.map((t) => ({
		name: t.name,
		description: t.description ?? "",
		input_schema: t.inputSchema ?? { type: "object", properties: {} },
	}));
}

async function callClaudeChoiceOnly(
	apiKey: string,
	model: string,
	tools: Array<Record<string, unknown>>,
	prompt: string,
): Promise<{ chosenTool: string | null; chosenArgs: Record<string, unknown> }> {
	const res = await fetch("https://api.anthropic.com/v1/messages", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"x-api-key": apiKey,
			"anthropic-version": "2023-06-01",
		},
		body: JSON.stringify({
			model,
			max_tokens: 512,
			tools,
			messages: [{ role: "user", content: prompt }],
		}),
	});
	if (!res.ok) {
		throw new Error(`Anthropic API failed with HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
	}
	const data = (await res.json()) as {
		content?: Array<{ type: string; name?: string; input?: Record<string, unknown> }>;
	};
	const toolUse = data.content?.find((b) => b.type === "tool_use");
	return {
		chosenTool: toolUse?.name ?? null,
		chosenArgs: toolUse?.input ?? {},
	};
}

async function callClaudeWithMcpConnector(
	apiKey: string,
	model: string,
	mcpUrl: string,
	token: string,
	prompt: string,
): Promise<{ calledTools: string[]; stopReason: string }> {
	const res = await fetch("https://api.anthropic.com/v1/messages", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"x-api-key": apiKey,
			"anthropic-version": "2023-06-01",
			"anthropic-beta": "mcp-client-2025-11-20",
		},
		body: JSON.stringify({
			model,
			max_tokens: 1024,
			mcp_servers: [
				{
					type: "url",
					url: mcpUrl,
					name: "stockroom-staging",
					authorization_token: token,
				},
			],
			messages: [{ role: "user", content: prompt }],
		}),
	});
	if (!res.ok) {
		throw new Error(`Anthropic MCP connector failed with HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
	}
	const data = (await res.json()) as {
		stop_reason?: string;
		content?: Array<{ type: string; name?: string }>;
	};
	const calledTools = (data.content ?? [])
		.filter((b) => b.type === "mcp_tool_use" || b.type === "tool_use")
		.map((b) => b.name ?? "")
		.filter(Boolean);
	return { calledTools, stopReason: data.stop_reason ?? "unknown" };
}

function argsMatch(expected: Record<string, unknown>, actual: Record<string, unknown>): boolean {
	for (const [k, v] of Object.entries(expected)) {
		if (actual[k] !== v) return false;
	}
	return true;
}

async function main() {
	const validateOnly = process.argv.includes("--validate-only");
	const dataset = loadDataset();

	if (validateOnly) {
		console.log(`Eval dataset OK: ${dataset.prompts.length} prompts (${dataset.prompts.filter((p) => p.readOnly).length} read-only, ${dataset.prompts.filter((p) => p.expectedWidget).length} with widgets).`);
		return;
	}

	const apiKey = readLocalDevVar("ANTHROPIC_API_KEY");
	const mcpUrl = readLocalDevVar("EVAL_MCP_URL");
	const token = readLocalDevVar("EVAL_MCP_TOKEN_A");
	const model = readLocalDevVar("EVAL_MODEL") ?? "claude-sonnet-4-20250514";

	if (!apiKey || !mcpUrl || !token) {
		console.log(
			"Skipping live API evals: set ANTHROPIC_API_KEY, EVAL_MCP_URL, and EVAL_MCP_TOKEN_A in .dev.vars (or complete the manual 30-prompt pass in evals/results.md per docs/quratulain-zero-cost-ai-workflow.md).",
		);
		process.exit(0);
	}

	console.log(`Fetching tools/list from ${mcpUrl} ...`);
	const tools = await fetchToolsList(mcpUrl, token);
	console.log(`Loaded ${tools.length} tool definitions. Running Part 1 (choice-only, 30 prompts)...`);

	const rows: string[] = [];
	let choicePass = 0;
	for (const p of dataset.prompts) {
		const { chosenTool, chosenArgs } = await callClaudeChoiceOnly(apiKey, model, tools, p.prompt);
		const toolOk = chosenTool === p.expectedTool;
		const argOk = argsMatch(p.expectedArgs, chosenArgs);
		const pass = toolOk && argOk;
		if (pass) choicePass += 1;
		rows.push(
			`| ${p.id} | ${p.role} | \`${p.expectedTool}\` | \`${chosenTool ?? "none"}\` | ${argOk ? "yes" : "no"} | ${p.expectedWidget ? `\`${p.expectedWidget}\`` : "—"} | ${pass ? "PASS" : "FAIL"} |`,
		);
	}

	console.log(`Part 1 complete: ${choicePass}/${dataset.prompts.length} passed.`);

	const readOnlySubset = dataset.prompts.filter((p) => p.readOnly).slice(0, 5);
	console.log(`Running Part 2 (live MCP connector, ${readOnlySubset.length} read-only prompts)...`);
	const liveRows: string[] = [];
	let livePass = 0;
	for (const p of readOnlySubset) {
		const res = await callClaudeWithMcpConnector(apiKey, model, mcpUrl, token, p.prompt);
		const ok = res.calledTools.includes(p.expectedTool);
		if (ok) livePass += 1;
		liveRows.push(
			`| ${p.id} | \`${p.expectedTool}\` | ${res.calledTools.map((t) => `\`${t}\``).join(", ") || "none"} | ${ok ? "PASS" : "FAIL"} |`,
		);
	}

	const report = [
		`# Eval Results — ${new Date().toISOString().slice(0, 10)}`,
		"",
		`- **Model:** \`${model}\``,
		`- **Staging MCP URL:** \`${mcpUrl}\``,
		`- **Part 1 (choice-only):** ${choicePass} / ${dataset.prompts.length}`,
		`- **Part 2 (read-only MCP connector):** ${livePass} / ${readOnlySubset.length}`,
		"",
		"## Part 1: Choice-Only Eval (30 prompts)",
		"",
		"| ID | Role | Expected Tool | Chosen Tool | Args Match | Expected Widget | Result |",
		"| --- | --- | --- | --- | --- | --- | --- |",
		...rows,
		"",
		"## Part 2: Live Read-Only MCP Connector Run",
		"",
		"| ID | Expected Tool | Called Tools | Result |",
		"| --- | --- | --- | --- |",
		...liveRows,
		"",
		"## Manual Pass (claude.ai, Claude Desktop, ChatGPT)",
		"",
		"Record pass/fail per client after running the prompts manually (widgets and confirmation prompts cannot be verified by the API alone).",
		"",
		"| ID | Expected Tool | Widget | claude.ai | Claude Desktop | ChatGPT | Notes |",
		"| --- | --- | --- | --- | --- | --- | --- |",
		...dataset.prompts.map(
			(p) => `| ${p.id} | \`${p.expectedTool}\` | ${p.expectedWidget ? `\`${p.expectedWidget}\`` : "—"} | pending | pending | pending | |`,
		),
		"",
	].join("\n");

	writeFileSync(resolve(import.meta.dirname, "results.md"), report, "utf8");
	console.log(`Wrote evals/results.md (${choicePass}/${dataset.prompts.length} choice-only, ${livePass}/${readOnlySubset.length} live).`);
}

main().catch((err) => {
	console.error("Eval run failed:", err);
	process.exit(1);
});
