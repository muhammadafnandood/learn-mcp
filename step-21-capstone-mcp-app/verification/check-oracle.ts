import { readFileSync } from "node:fs";
import { resolve } from "node:path";

interface OracleCase {
	id: string;
	user: "A" | "B";
	tool: string;
	args: Record<string, unknown>;
	path: string;
	expected: unknown;
	mode: "exact" | "contains" | "is_error" | "not_equal";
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

function getByPath(obj: unknown, path: string): unknown {
	if (!path) return obj;
	return path.split(".").reduce<unknown>((cur, seg) => {
		if (cur && typeof cur === "object" && seg in cur) {
			return (cur as Record<string, unknown>)[seg];
		}
		return undefined;
	}, obj);
}

async function callMcpTool(
	mcpUrl: string,
	token: string,
	tool: string,
	args: Record<string, unknown>,
): Promise<{ isError: boolean; structuredContent: unknown; text: string }> {
	const res = await fetch(mcpUrl, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			authorization: `Bearer ${token}`,
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name: tool, arguments: args },
		}),
	});
	if (!res.ok) throw new Error(`HTTP ${res.status} calling ${tool}`);
	const raw = await res.text();
	const jsonLine = raw.startsWith("data:")
		? raw.split(/\r?\n/).find((l) => l.startsWith("data:"))?.slice(5).trim() ?? raw
		: raw;
	const parsed = JSON.parse(jsonLine) as {
		error?: { message?: string };
		result?: {
			isError?: boolean;
			structuredContent?: unknown;
			content?: Array<{ type: string; text?: string }>;
		};
	};
	if (parsed.error) {
		return { isError: true, structuredContent: null, text: parsed.error.message ?? "RPC error" };
	}
	const text = parsed.result?.content?.map((c) => c.text ?? "").join("\n") ?? "";
	return {
		isError: Boolean(parsed.result?.isError),
		structuredContent: parsed.result?.structuredContent ?? null,
		text,
	};
}

async function main() {
	const mcpUrl = readLocalDevVar("EVAL_MCP_URL");
	const tokenA = readLocalDevVar("EVAL_MCP_TOKEN_A");
	const tokenB = readLocalDevVar("EVAL_MCP_TOKEN_B");
	const casesPath = resolve(import.meta.dirname, "oracle.cases.json");

	let cases: OracleCase[];
	try {
		cases = JSON.parse(readFileSync(casesPath, "utf8")) as OracleCase[];
	} catch {
		console.log(
			"No verification/oracle.cases.json found yet. Fill verification/oracle.md yourself, then save your machine-readable cases in verification/oracle.cases.json and re-run `npm run verify:oracle`.",
		);
		return;
	}

	if (!mcpUrl || !tokenA || !tokenB) {
		console.log(
			"Set EVAL_MCP_URL, EVAL_MCP_TOKEN_A, and EVAL_MCP_TOKEN_B in .dev.vars to compare live MCP results against your oracle.",
		);
		return;
	}

	let mismatches = 0;
	for (const c of cases) {
		const token = c.user === "A" ? tokenA : tokenB;
		const res = await callMcpTool(mcpUrl, token, c.tool, c.args);
		const actual = getByPath(res.structuredContent, c.path);
		let ok = false;
		if (c.mode === "is_error") ok = res.isError === Boolean(c.expected);
		else if (c.mode === "exact") ok = JSON.stringify(actual) === JSON.stringify(c.expected);
		else if (c.mode === "contains") ok = String(actual ?? res.text).includes(String(c.expected));
		else if (c.mode === "not_equal") ok = JSON.stringify(actual) !== JSON.stringify(c.expected);

		console.log(`${ok ? "PASS" : "MISMATCH"} [${c.id}] ${c.tool} (user ${c.user}) expected=${JSON.stringify(c.expected)} actual=${JSON.stringify(c.mode === "is_error" ? res.isError : actual)}`);
		if (!ok) mismatches += 1;
	}

	if (mismatches > 0) {
		console.error(`Oracle comparison finished with ${mismatches} mismatch(es). Stop and decide whether the oracle or the code is wrong before editing code.`);
		process.exit(1);
	}
	console.log(`All ${cases.length} oracle case(s) matched.`);
}

main().catch((err) => {
	console.error("Oracle script failed:", err);
	process.exit(1);
});
