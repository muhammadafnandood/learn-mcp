import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { formatPkr, useMcpWidget } from "./host-bridge.ts";
import type { SalesSummaryPayload } from "./types.ts";

type GroupBy = "month" | "product" | "customer";

interface ChartPoint {
	label: string;
	subLabel: string;
	value: number;
	secondaryCount: number;
}

function toChartPoints(summary: SalesSummaryPayload): ChartPoint[] {
	return summary.rows.map((row) => {
		if (summary.groupBy === "product") {
			return {
				label: String(row.product_name ?? row.product_id ?? "Product"),
				subLabel: String(row.category ?? ""),
				value: Number(row.revenue_pkr ?? 0),
				secondaryCount: Number(row.units_sold ?? 0),
			};
		}
		if (summary.groupBy === "customer") {
			return {
				label: String(row.customer_name ?? row.customer_id ?? "Customer"),
				subLabel: String(row.city ?? ""),
				value: Number(row.revenue_pkr ?? 0),
				secondaryCount: Number(row.orders ?? 0),
			};
		}
		return {
			label: String(row.month ?? "Month"),
			subLabel: `${Number(row.orders ?? 0)} order(s)`,
			value: Number(row.revenue_pkr ?? 0),
			secondaryCount: Number(row.units_sold ?? 0),
		};
	});
}

function truncateLabel(text: string, maxLen = 18): string {
	return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

export function SalesChartWidget() {
	const widget = useMcpWidget<SalesSummaryPayload>("StockroomSalesChart");
	const [overrideSummary, setOverrideSummary] = useState<SalesSummaryPayload | null>(null);
	const [switching, setSwitching] = useState<GroupBy | null>(null);
	const [switchError, setSwitchError] = useState<string | null>(null);
	const [showTable, setShowTable] = useState(false);

	const active = overrideSummary ?? widget.data;
	const points = useMemo(() => (active ? toChartPoints(active) : []), [active]);
	const maxValue = useMemo(() => Math.max(1, ...points.map((p) => p.value)), [points]);

	async function handleGroupBy(groupBy: GroupBy) {
		if (switching) return;
		setSwitching(groupBy);
		setSwitchError(null);
		const args: Record<string, unknown> = {
			...widget.toolInput,
			groupBy,
		};
		const res = await widget.callTool<SalesSummaryPayload>("get_sales_summary", args);
		setSwitching(null);
		if (res.error || !res.data) {
			setSwitchError(res.error ?? `Could not load summary grouped by ${groupBy}.`);
			return;
		}
		setOverrideSummary(res.data);
	}

	const countLabel = active?.groupBy === "customer" ? "Orders" : "Units";
	const rowHeight = 32;
	const svgHeight = Math.max(84, points.length * rowHeight + 24);
	const labelWidth = 148;
	const valueWidth = 96;
	const barAreaWidth = 260;
	const totalSvgWidth = labelWidth + barAreaWidth + valueWidth;
	const padding = widget.safeAreaPadding;

	return (
		<div
			className={`sr-root${widget.superseded ? " sr-superseded" : ""}`}
			style={{
				padding: `${padding.top}px ${padding.right}px ${padding.bottom}px ${padding.left}px`,
			}}
		>
			<div className="sr-card" role="region" aria-label="Company Sales Revenue Chart">
				<div className="sr-header">
					<div className="sr-title-group">
						<h2 className="sr-title">Sales Summary Chart</h2>
						<p className="sr-subtitle">
							{active?.summary ??
								(widget.isConnected ? "Loading sales summary..." : "Connecting to host...")}
						</p>
					</div>
					<div className="sr-controls" role="group" aria-label="Group sales by">
						{(["month", "product", "customer"] as const).map((group) => (
							<button
								key={group}
								type="button"
								className={`sr-btn${active?.groupBy === group ? " sr-btn-active" : ""}`}
								disabled={Boolean(switching)}
								aria-pressed={active?.groupBy === group}
								onClick={() => void handleGroupBy(group)}
							>
								{switching === group ? "Loading..." : group[0]!.toUpperCase() + group.slice(1)}
							</button>
						))}
					</div>
				</div>

				<div className="sr-body">
					{widget.connectError && (
						<div className="sr-alert sr-alert-error" role="alert">
							Connection error: {widget.connectError}
						</div>
					)}

					{widget.toolError && (
						<div className="sr-alert sr-alert-error" role="alert">
							{widget.toolError}
						</div>
					)}

					{switchError && (
						<div className="sr-alert sr-alert-error" role="alert">
							{switchError}
						</div>
					)}

					{active && !widget.toolError && (
						<>
							<div className="sr-kpi-grid">
								<div className="sr-kpi">
									<div className="sr-kpi-label">Orders</div>
									<div className="sr-kpi-value">
										{active.totals.orderCount.toLocaleString("en-US")}
									</div>
								</div>
								<div className="sr-kpi">
									<div className="sr-kpi-label">Units Sold</div>
									<div className="sr-kpi-value">
										{active.totals.unitsSold.toLocaleString("en-US")}
									</div>
								</div>
								<div className="sr-kpi">
									<div className="sr-kpi-label">Total Revenue</div>
									<div className="sr-kpi-value">{formatPkr(active.totals.revenuePkr)}</div>
								</div>
							</div>

							{points.length === 0 ? (
								<div className="sr-empty">No sales data found for the selected range.</div>
							) : (
								<>
									<div className="sr-chart-wrap">
										<svg
											viewBox={`0 0 ${totalSvgWidth} ${svgHeight}`}
											width="100%"
											role="img"
											aria-label={`Horizontal bar chart showing sales revenue by ${active.groupBy}`}
											style={{ display: "block", maxHeight: 420 }}
										>
											{points.map((pt, idx) => {
												const y = 12 + idx * rowHeight;
												const width = Math.max(4, Math.round((pt.value / maxValue) * barAreaWidth));
												return (
													<g key={`${pt.label}-${idx}`}>
														<text
															x={labelWidth - 10}
															y={y + 15}
															textAnchor="end"
															fill="var(--sr-ink)"
															fontSize="11.5"
														>
															{truncateLabel(pt.label)}
														</text>
														<rect
															x={labelWidth}
															y={y + 3}
															width={barAreaWidth}
															height={16}
															rx={4}
															fill="var(--sr-accent-bg)"
														/>
														<rect
															x={labelWidth}
															y={y + 3}
															width={width}
															height={16}
															rx={4}
															fill="var(--sr-accent)"
														>
															<title>{`${pt.label}: ${formatPkr(pt.value)} (${pt.secondaryCount} ${countLabel.toLowerCase()})`}</title>
														</rect>
														<text
															x={labelWidth + barAreaWidth + 8}
															y={y + 15}
															fill="var(--sr-muted)"
															fontSize="11"
														>
															{formatPkr(pt.value)}
														</text>
													</g>
												);
											})}
										</svg>
									</div>

									<div style={{ marginTop: 10 }}>
										<button
											type="button"
											className="sr-btn"
											aria-expanded={showTable}
											onClick={() => setShowTable((prev) => !prev)}
										>
											{showTable ? "Hide data table" : "Show accessible data table"}
										</button>
									</div>

									<div className={showTable ? "sr-table-wrap" : "sr-only"} style={{ marginTop: 8 }}>
										<table className="sr-table">
											<thead>
												<tr>
													<th>{active.groupBy[0]!.toUpperCase() + active.groupBy.slice(1)}</th>
													<th>Detail</th>
													<th className="sr-num">{countLabel}</th>
													<th className="sr-num">Revenue</th>
												</tr>
											</thead>
											<tbody>
												{points.map((pt, idx) => (
													<tr key={`${pt.label}-row-${idx}`}>
														<td>{pt.label}</td>
														<td>{pt.subLabel}</td>
														<td className="sr-num">{pt.secondaryCount}</td>
														<td className="sr-num">{formatPkr(pt.value)}</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								</>
							)}
						</>
					)}
				</div>

				<div className="sr-footer">
					<span>Grouped by {active?.groupBy ?? "month"} · Scoped to signed-in company</span>
					<button
						type="button"
						className="sr-btn"
						disabled={widget.superseded}
						onClick={() => void widget.sendChatMessage("Show me the orders table.")}
					>
						View orders table
					</button>
				</div>
			</div>
		</div>
	);
}

const mountNode = document.getElementById("root");
if (mountNode) {
	createRoot(mountNode).render(<SalesChartWidget />);
}
