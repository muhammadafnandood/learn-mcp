import {
	WorkflowEntrypoint,
	type WorkflowEvent,
	type WorkflowStep,
} from "cloudflare:workers";
import { z } from "zod";
import { withTenantDatabase } from "./db.ts";
import { createTraceContext, withSpan } from "./observability.ts";
import { getTenantContext, type TenantContext } from "./tenant.ts";

export interface SalesReportWorkflowParams {
	runId: string;
	year: number;
	traceId?: string;
	tenant: {
		orgId: string;
		userId: string;
		role: string;
		tier: "shared" | "dedicated";
	};
}

export interface ReportApprovalPayload {
	approvedByUserId: string;
}

export const StartSalesReportSchema = z.object({
	year: z
		.number()
		.int()
		.min(2020)
		.max(2100)
		.optional()
		.describe("Calendar year for the sales report (defaults to current UTC year)."),
});

export const StartSalesReportOutputSchema = z.object({
	runId: z.string(),
	year: z.number().int(),
	status: z.string(),
	message: z.string(),
});

export const GetReportStatusSchema = z.object({
	runId: z.string().min(1, "runId is required."),
});

export const GetReportStatusOutputSchema = z.object({
	runId: z.string(),
	year: z.number().int(),
	status: z.string(),
	currentStep: z.string(),
	totalOrders: z.number().int(),
	totalUnits: z.number().int(),
	totalRevenuePkr: z.number(),
	summary: z.record(z.string(), z.unknown()),
	approvedByUserId: z.string().nullable(),
	refusedReason: z.string().nullable(),
});

export const ApproveReportSchema = z.object({
	runId: z.string().min(1, "runId is required."),
});

export const ApproveReportOutputSchema = z.object({
	runId: z.string(),
	status: z.string(),
	approvedByUserId: z.string(),
	message: z.string(),
});

function buildTenantCtx(p: SalesReportWorkflowParams): TenantContext {
	return {
		orgId: p.tenant.orgId,
		userId: p.tenant.userId,
		email: "",
		orgName: "",
		role: p.tenant.role,
		scopes: [],
		tier: p.tenant.tier,
		databaseBinding:
			p.tenant.tier === "dedicated" ? "HYPERDRIVE_ENTERPRISE" : "HYPERDRIVE",
		requestId: p.runId,
		...(p.traceId ? { traceId: p.traceId } : {}),
		origin: "",
	};
}

async function verifyMemberRole(
	env: Env,
	orgId: string,
	userId: string,
	allowedRoles: string[],
): Promise<{ ok: boolean; reason?: string }> {
	if (!env.AUTH_DB) {
		return { ok: true };
	}
	const row = await env.AUTH_DB.prepare(
		`SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1`,
	)
		.bind(userId, orgId)
		.first<{ role: string }>();
	if (!row) {
		return { ok: false, reason: "User is no longer a member of this company." };
	}
	if (!allowedRoles.includes(row.role.toLowerCase())) {
		return {
			ok: false,
			reason: `Role "${row.role}" is not permitted for this action.`,
		};
	}
	return { ok: true };
}

export class GenerateSalesReportWorkflow extends WorkflowEntrypoint<
	Env,
	SalesReportWorkflowParams
> {
	override async run(
		event: WorkflowEvent<SalesReportWorkflowParams>,
		step: WorkflowStep,
	): Promise<void> {
		const params = event.payload;
		const tenantCtx = buildTenantCtx(params);
		const trace = params.traceId
			? { traceId: params.traceId, spanId: "0000000000000000", requestId: params.runId }
			: createTraceContext(params.runId);

		await step.do("init-report-record", async () => {
			await withSpan(
				{
					component: "workflow",
					operation: "sales_report.init",
					trace,
					orgId: tenantCtx.orgId,
					userId: tenantCtx.userId,
					meta: { runId: params.runId, year: params.year },
				},
				() =>
					withTenantDatabase(tenantCtx, this.env, async (client) => {
						await client.query(
							`INSERT INTO sales_reports (run_id, org_id, started_by_user_id, year, status, current_step)
							 VALUES ($1, $2, $3, $4, 'running', 'init-report-record')
							 ON CONFLICT (run_id) DO NOTHING`,
							[params.runId, params.tenant.orgId, params.tenant.userId, params.year],
						);
					}),
			);
		});

		const computed = await step.do("fetch-and-compute-sales", async () => {
			return withTenantDatabase(tenantCtx, this.env, async (client) => {
				const byMonth: Record<string, { orders: number; units: number; revenuePkr: number }> = {};
				const byProduct: Record<string, { units: number; revenuePkr: number }> = {};
				const byCustomer: Record<string, { orders: number; revenuePkr: number }> = {};
				const seenOrders = new Set<string>();
				let totalUnits = 0;
				let totalRevenuePkr = 0;

				const pageSize = 500;
				let offset = 0;
				while (true) {
					const res = await client.query(
						`SELECT o.order_id,
						        TO_CHAR(o.order_date, 'YYYY-MM') AS month,
						        o.customer_id,
						        oi.product_id,
						        oi.quantity,
						        (oi.quantity * oi.unit_price)::bigint AS line_total
						 FROM orders o
						 JOIN order_items oi ON oi.order_id = o.order_id AND oi.org_id = o.org_id
						 WHERE o.org_id = $1
						   AND EXTRACT(YEAR FROM o.order_date) = $2
						 ORDER BY o.order_date ASC, o.order_id ASC
						 LIMIT $3 OFFSET $4`,
						[params.tenant.orgId, params.year, pageSize, offset],
					);
					for (const row of res.rows) {
						const orderId = String(row.order_id);
						const month = String(row.month);
						const customerId = String(row.customer_id);
						const sku = String(row.product_id);
						const qty = Number(row.quantity);
						const lineTotal = Number(row.line_total);

						const isNewOrder = !seenOrders.has(orderId);
						if (isNewOrder) seenOrders.add(orderId);

						if (!byMonth[month]) byMonth[month] = { orders: 0, units: 0, revenuePkr: 0 };
						if (isNewOrder) byMonth[month]!.orders += 1;
						byMonth[month]!.units += qty;
						byMonth[month]!.revenuePkr += lineTotal;

						if (!byProduct[sku]) byProduct[sku] = { units: 0, revenuePkr: 0 };
						byProduct[sku]!.units += qty;
						byProduct[sku]!.revenuePkr += lineTotal;

						if (!byCustomer[customerId]) byCustomer[customerId] = { orders: 0, revenuePkr: 0 };
						if (isNewOrder) byCustomer[customerId]!.orders += 1;
						byCustomer[customerId]!.revenuePkr += lineTotal;

						totalUnits += qty;
						totalRevenuePkr += lineTotal;
					}
					if (res.rows.length < pageSize) break;
					offset += pageSize;
				}

				return {
					totalOrders: seenOrders.size,
					totalUnits,
					totalRevenuePkr,
					byMonth,
					byProduct,
					byCustomer,
				};
			});
		});

		await step.do("save-draft-report", async () => {
			await withTenantDatabase(tenantCtx, this.env, async (client) => {
				await client.query(
					`UPDATE sales_reports
					 SET status = 'awaiting_approval',
					     current_step = 'awaiting_approval',
					     total_orders = $3,
					     total_units = $4,
					     total_revenue_pkr = $5,
					     summary_json = $6::jsonb,
					     updated_at = NOW()
					 WHERE org_id = $1 AND run_id = $2`,
					[
						params.tenant.orgId,
						params.runId,
						computed.totalOrders,
						computed.totalUnits,
						computed.totalRevenuePkr,
						JSON.stringify({
							byMonth: computed.byMonth,
							byProduct: computed.byProduct,
							byCustomer: computed.byCustomer,
						}),
					],
				);
			});
		});

		const approvalEvent = await step.waitForEvent<ReportApprovalPayload>(
			"wait-for-admin-approval",
			{
				type: "report-approval",
				timeout: "7 days",
			},
		);

		await step.do("publish-report", async () => {
			const approverId = approvalEvent.payload.approvedByUserId;
			const starterCheck = await verifyMemberRole(
				this.env,
				params.tenant.orgId,
				params.tenant.userId,
				["owner", "admin", "member"],
			);
			const approverCheck = await verifyMemberRole(
				this.env,
				params.tenant.orgId,
				approverId,
				["owner", "admin"],
			);

			await withTenantDatabase(tenantCtx, this.env, async (client) => {
				if (!starterCheck.ok || !approverCheck.ok) {
					const reason = !approverCheck.ok
						? `Approver check failed: ${approverCheck.reason}`
						: `Starter check failed: ${starterCheck.reason}`;
					await client.query(
						`UPDATE sales_reports
						 SET status = 'refused',
						     current_step = 'publish-report',
						     refused_reason = $3,
						     updated_at = NOW()
						 WHERE org_id = $1 AND run_id = $2`,
						[params.tenant.orgId, params.runId, reason],
					);
					return;
				}

				await client.query(
					`UPDATE sales_reports
					 SET status = 'published',
					     current_step = 'published',
					     approved_by_user_id = $3,
					     published_at = NOW(),
					     updated_at = NOW()
					 WHERE org_id = $1 AND run_id = $2`,
					[params.tenant.orgId, params.runId, approverId],
				);
			});
		});
	}
}

export async function startSalesReport(
	env: Env,
	yearInput?: number,
): Promise<z.infer<typeof StartSalesReportOutputSchema>> {
	const tenant = getTenantContext();
	const year = yearInput ?? new Date().getUTCFullYear();
	const runId = `RPT-${year}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

	if (!env.SALES_REPORT_WORKFLOW) {
		throw new Error("SALES_REPORT_WORKFLOW binding is not configured.");
	}

	const trace = tenant.traceId
		? { traceId: tenant.traceId, spanId: "0000000000000000", requestId: tenant.requestId }
		: createTraceContext(tenant.requestId);

	await withSpan(
		{
			component: "workflow",
			operation: "sales_report.create",
			trace,
			orgId: tenant.orgId,
			userId: tenant.userId,
			tool: "start_sales_report",
			meta: { runId, year },
		},
		() =>
			env.SALES_REPORT_WORKFLOW.create({
				id: runId,
				params: {
					runId,
					year,
					traceId: trace.traceId,
					tenant: {
						orgId: tenant.orgId,
						userId: tenant.userId,
						role: tenant.role,
						tier: tenant.tier,
					},
				},
			}),
	);

	return {
		runId,
		year,
		status: "running",
		message: `Started durable sales report workflow (${runId}) for ${year}. Use get_report_status to track progress.`,
	};
}

export async function getReportStatus(
	env: Env,
	runId: string,
): Promise<z.infer<typeof GetReportStatusOutputSchema>> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT run_id, year, status, current_step, total_orders, total_units, total_revenue_pkr, summary_json, approved_by_user_id, refused_reason
			 FROM sales_reports
			 WHERE org_id = $1 AND run_id = $2
			 LIMIT 1`,
			[tenant.orgId, runId],
		);
		if (res.rows.length === 0) {
			throw new Error(`Sales report "${runId}" was not found for your company.`);
		}
		const row = res.rows[0]!;
		return {
			runId: String(row.run_id),
			year: Number(row.year),
			status: String(row.status),
			currentStep: String(row.current_step),
			totalOrders: Number(row.total_orders),
			totalUnits: Number(row.total_units),
			totalRevenuePkr: Number(row.total_revenue_pkr),
			summary: (row.summary_json as Record<string, unknown>) ?? {},
			approvedByUserId: row.approved_by_user_id ? String(row.approved_by_user_id) : null,
			refusedReason: row.refused_reason ? String(row.refused_reason) : null,
		};
	});
}

export async function approveReport(
	env: Env,
	runId: string,
): Promise<z.infer<typeof ApproveReportOutputSchema>> {
	const tenant = getTenantContext();
	const role = tenant.role.toLowerCase();
	if (role !== "owner" && role !== "admin") {
		throw new Error("Only a company admin or owner can approve and publish a sales report.");
	}

	await withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT run_id, status FROM sales_reports WHERE org_id = $1 AND run_id = $2 LIMIT 1`,
			[tenant.orgId, runId],
		);
		if (res.rows.length === 0) {
			throw new Error(`Sales report "${runId}" was not found for your company.`);
		}
	});

	if (!env.SALES_REPORT_WORKFLOW) {
		throw new Error("SALES_REPORT_WORKFLOW binding is not configured.");
	}

	const instance = await env.SALES_REPORT_WORKFLOW.get(runId);
	await instance.sendEvent({
		type: "report-approval",
		payload: { approvedByUserId: tenant.userId } satisfies ReportApprovalPayload,
	});

	return {
		runId,
		status: "approval_sent",
		approvedByUserId: tenant.userId,
		message: `Approval event sent to workflow ${runId}. Call get_report_status to confirm publication.`,
	};
}
