import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

function readLocalDevVar(key: string): string | undefined {
	if (process.env[key]?.trim()) {
		return process.env[key].trim();
	}
	try {
		const raw = readFileSync(resolve(import.meta.dirname, ".dev.vars"), "utf8");
		for (const line of raw.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith("#")) continue;
			const eq = trimmed.indexOf("=");
			if (eq <= 0) continue;
			if (trimmed.slice(0, eq).trim() === key) {
				const value = trimmed
					.slice(eq + 1)
					.trim()
					.replace(/^["']|["']$/g, "");
				return value || undefined;
			}
		}
	} catch {
		return undefined;
	}
	return undefined;
}

const lm = readLocalDevVar("CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE");
const lmEnterprise = readLocalDevVar(
	"CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE",
);
const localHyperdriveConnectionString =
	lm ?? (process.env.VITEST ? "postgresql://postgres:postgres@localhost:5432/neondb" : undefined);
const localEnterpriseConnectionString =
	lmEnterprise ??
	(process.env.VITEST ? "postgresql://postgres:postgres@localhost:5432/neondb" : undefined);

const localHyperdriveEnterpriseId = readLocalDevVar("HYPERDRIVE_ENTERPRISE_ID");
const hasConfiguredEnterpriseHyperdrive =
	Boolean(localHyperdriveEnterpriseId) && !localHyperdriveEnterpriseId!.startsWith("REPLACE_WITH");

export default defineConfig(({ mode }) => {
	const workerName =
		mode === "staging"
			? "learn-mcp-step-18-staging"
			: mode === "production"
				? "learn-mcp-step-18-prod"
				: "learn-mcp-step-18";

	return {
		worker: {
			name: workerName,
			compatibilityDate: "2026-12-22",
			entrypoint,
			exports: {
				UserState: exports.durableObject({ storage: "sqlite" }),
				GenerateSalesReportWorkflow: exports.workflow({
					name:
						mode === "staging"
							? "generate_sales_report_step_18_staging"
							: mode === "production"
								? "generate_sales_report_step_18_prod"
								: "generate_sales_report_step_18",
				}),
			},
			env: {
				ORDER_IMPORTS_QUEUE: bindings.queue({ name: "learn-mcp-step-12-order-imports" }),
				SALES_REPORT_WORKFLOW: bindings.workflow({
					name:
						mode === "staging"
							? "generate_sales_report_step_18_staging"
							: mode === "production"
								? "generate_sales_report_step_18_prod"
								: "generate_sales_report_step_18",
					worker: workerName,
					exportName: "GenerateSalesReportWorkflow",
				}),
				AUTH_DB: bindings.d1({ id: "c0ba4843-b73c-4e68-9fd2-fe30b9288225" }),
				SETTINGS_KV: bindings.kv({ id: "63716b495b814a258287649b89c6b827" }),
				AI: bindings.ai(),
				BETTER_AUTH_SECRET: bindings.secret(),
				HYPERDRIVE: bindings.hyperdrive({
					id: readLocalDevVar("HYPERDRIVE_ID") ?? "2563aa3060cc4a6a8fbf68c432e63b7e",
					...(localHyperdriveConnectionString
						? { dev: { connectionString: localHyperdriveConnectionString } }
						: {}),
				}),
				...(hasConfiguredEnterpriseHyperdrive || process.env.VITEST
					? {
							HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
								id: localHyperdriveEnterpriseId ?? "REPLACE_WITH_HYPERDRIVE_ENTERPRISE_ID",
								...(localEnterpriseConnectionString
									? { dev: { connectionString: localEnterpriseConnectionString } }
									: {}),
							}),
						}
					: {}),
			},
		},
	};
});
