import { z } from "zod";
import { withTenantDatabase } from "./db.ts";
import { getTenantContext } from "./tenant.ts";

export type McpTaskStatus =
	| "working"
	| "input_required"
	| "completed"
	| "failed"
	| "cancelled";

export interface McpTaskView {
	taskId: string;
	status: McpTaskStatus;
	statusMessage: string;
	progress: number;
	total: number;
	currentStep: string;
	result?: Record<string, unknown>;
	inputRequest?: {
		message: string;
		requestedSchema: Record<string, unknown>;
	};
}

export const GenerateSalesReportTaskSchema = z.object({
	year: z
		.number()
		.int()
		.min(2020)
		.max(2100)
		.optional()
		.describe("Calendar year for the sales report (defaults to current UTC year)."),
	months: z
		.number()
		.int()
		.min(1)
		.max(36)
		.optional()
		.describe("Number of months to cover. Values > 12 require user confirmation via input_required."),
});

export const GenerateSalesReportTaskOutputSchema = z.object({
	taskId: z.string(),
	status: z.enum(["working", "input_required", "completed", "failed", "cancelled"]),
	statusMessage: z.string(),
	year: z.number().int(),
	months: z.number().int(),
});

function mapDbStatusToTaskStatus(dbStatus: string): McpTaskStatus {
	switch (dbStatus) {
		case "published":
			return "completed";
		case "awaiting_approval":
			return "input_required";
		case "refused":
		case "failed":
			return "failed";
		case "cancelled":
			return "cancelled";
		default:
			return "working";
	}
}

function progressForStep(step: string, status: McpTaskStatus): { progress: number; total: number } {
	if (status === "completed") return { progress: 4, total: 4 };
	if (status === "input_required") return { progress: 3, total: 4 };
	if (step === "save-draft-report") return { progress: 3, total: 4 };
	if (step === "fetch-and-compute-sales") return { progress: 2, total: 4 };
	return { progress: 1, total: 4 };
}

export async function startSalesReportTask(
	env: Env,
	yearInput?: number,
	monthsInput?: number,
): Promise<z.infer<typeof GenerateSalesReportTaskOutputSchema>> {
	const tenant = getTenantContext();
	const year = yearInput ?? new Date().getUTCFullYear();
	const months = monthsInput ?? 12;
	const taskId = `RPT-${year}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

	if (!env.SALES_REPORT_WORKFLOW) {
		throw new Error("SALES_REPORT_WORKFLOW binding is not configured.");
	}

	await env.SALES_REPORT_WORKFLOW.create({
		id: taskId,
		params: {
			runId: taskId,
			year,
			tenant: {
				orgId: tenant.orgId,
				userId: tenant.userId,
				role: tenant.role,
				tier: tenant.tier,
			},
		},
	});

	return {
		taskId,
		status: months > 12 ? "input_required" : "working",
		statusMessage:
			months > 12
				? `Report covers ${months} months (> 12). Waiting for user confirmation via tasks/update.`
				: `Started task ${taskId} for ${year}. Poll with tasks/get or get_report_status.`,
		year,
		months,
	};
}

export async function getMcpTask(
	env: Env,
	taskId: string,
): Promise<McpTaskView | null> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT run_id, year, status, current_step, total_orders, total_units, total_revenue_pkr, summary_json, refused_reason
			 FROM sales_reports
			 WHERE org_id = $1 AND run_id = $2
			 LIMIT 1`,
			[tenant.orgId, taskId],
		);
		if (res.rows.length === 0) {
			return null;
		}
		const row = res.rows[0]!;
		const status = mapDbStatusToTaskStatus(String(row.status));
		const currentStep = String(row.current_step);
		const { progress, total } = progressForStep(currentStep, status);

		const view: McpTaskView = {
			taskId: String(row.run_id),
			status,
			statusMessage:
				row.refused_reason
					? String(row.refused_reason)
					: `Step ${progress}/${total}: ${currentStep} (${status})`,
			progress,
			total,
			currentStep,
		};

		if (status === "completed") {
			view.result = {
				year: Number(row.year),
				totalOrders: Number(row.total_orders),
				totalUnits: Number(row.total_units),
				totalRevenuePkr: Number(row.total_revenue_pkr),
				summary: (row.summary_json as Record<string, unknown>) ?? {},
			};
		} else if (status === "input_required") {
			view.inputRequest = {
				message: "Report is ready for admin approval before publishing.",
				requestedSchema: {
					type: "object",
					properties: {
						confirm: { type: "boolean", title: "Approve and publish report?" },
					},
					required: ["confirm"],
				},
			};
		}

		return view;
	});
}

export async function cancelMcpTask(
	env: Env,
	taskId: string,
): Promise<McpTaskView | null> {
	const tenant = getTenantContext();
	const found = await withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT run_id FROM sales_reports WHERE org_id = $1 AND run_id = $2 LIMIT 1`,
			[tenant.orgId, taskId],
		);
		if (res.rows.length === 0) return false;
		await client.query(
			`UPDATE sales_reports
			 SET status = 'refused',
			     current_step = 'cancelled',
			     refused_reason = 'Cancelled by user via tasks/cancel.',
			     updated_at = NOW()
			 WHERE org_id = $1 AND run_id = $2`,
			[tenant.orgId, taskId],
		);
		return true;
	});

	if (!found) return null;

	if (env.SALES_REPORT_WORKFLOW) {
		try {
			const instance = await env.SALES_REPORT_WORKFLOW.get(taskId);
			await instance.terminate();
		} catch {
			// Instance may already be terminated or completed
		}
	}

	return {
		taskId,
		status: "cancelled",
		statusMessage: "Cancelled by user via tasks/cancel.",
		progress: 0,
		total: 4,
		currentStep: "cancelled",
	};
}

export async function updateMcpTask(
	env: Env,
	taskId: string,
	confirm: boolean,
): Promise<McpTaskView | null> {
	const tenant = getTenantContext();
	const starter = await withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT run_id, started_by_user_id FROM sales_reports WHERE org_id = $1 AND run_id = $2 LIMIT 1`,
			[tenant.orgId, taskId],
		);
		if (res.rows.length === 0) return null;
		return String(res.rows[0]!.started_by_user_id);
	});

	if (!starter) return null;

	if (starter !== tenant.userId) {
		throw new Error("Only the user who started this task can submit tasks/update.");
	}

	if (env.AUTH_DB) {
		const member = await env.AUTH_DB.prepare(
			`SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1`,
		)
			.bind(tenant.userId, tenant.orgId)
			.first<{ role: string }>();
		if (!member) {
			await cancelMcpTask(env, taskId);
			return {
				taskId,
				status: "cancelled",
				statusMessage: "User is no longer a member of this company; task cancelled.",
				progress: 0,
				total: 4,
				currentStep: "cancelled",
			};
		}
	}

	if (!confirm) {
		return cancelMcpTask(env, taskId);
	}

	if (env.SALES_REPORT_WORKFLOW) {
		const instance = await env.SALES_REPORT_WORKFLOW.get(taskId);
		await instance.sendEvent({
			type: "report-approval",
			payload: { approvedByUserId: tenant.userId },
		});
	}

	return getMcpTask(env, taskId);
}
