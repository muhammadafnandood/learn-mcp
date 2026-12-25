import React from "react";
import { createRoot } from "react-dom/client";

interface TaskStatusProps {
	taskId?: string;
	status?: string;
	statusMessage?: string;
	year?: number;
	totalOrders?: number;
	totalRevenuePkr?: number;
}

function TaskStatusApp() {
	const data = (window as unknown as { __MCP_TOOL_OUTPUT__?: TaskStatusProps })
		.__MCP_TOOL_OUTPUT__ ?? {};
	const status = data.status ?? "working";
	const progressPct =
		status === "completed" ? 100 : status === "input_required" ? 75 : 40;

	return (
		<div className="widget-card">
			<div className="widget-header">
				<h2>Task Status</h2>
				<span className="badge">{status}</span>
			</div>
			<p className="muted">Task ID: {data.taskId ?? "pending"}</p>
			<div style={{ background: "#e5e7eb", borderRadius: 6, height: 10, margin: "12px 0" }}>
				<div
					style={{
						width: `${progressPct}%`,
						background: status === "failed" || status === "cancelled" ? "#ef4444" : "#2563eb",
						height: "100%",
						borderRadius: 6,
					}}
				/>
			</div>
			<p>{data.statusMessage ?? "Running durable sales report workflow..."}</p>
			{typeof data.totalOrders === "number" && (
				<div className="kpi-row">
					<div>Orders: {data.totalOrders}</div>
					<div>Revenue: PKR {data.totalRevenuePkr ?? 0}</div>
				</div>
			)}
		</div>
	);
}

const rootEl = document.getElementById("root");
if (rootEl) {
	createRoot(rootEl).render(<TaskStatusApp />);
}
