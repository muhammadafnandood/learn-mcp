import React from "react";
import { createRoot } from "react-dom/client";

interface DashboardProps {
	intent?: string;
	companyName?: string;
	totalOrders?: number;
	totalUnits?: number;
	totalRevenuePkr?: number;
	draftItemCount?: number;
	topCustomer?: string | null;
}

function KpiDashboardApp() {
	const data = (window as unknown as { __MCP_TOOL_OUTPUT__?: DashboardProps })
		.__MCP_TOOL_OUTPUT__ ?? {};

	return (
		<div style={{ fontFamily: "system-ui, sans-serif", padding: 16 }}>
			<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
				<h2 style={{ margin: 0 }}>{data.companyName ?? "Sales Dashboard"}</h2>
				<span style={{ fontSize: 12, padding: "2px 8px", borderRadius: 999, background: "#dbeafe", color: "#1e40af" }}>
					Intent-Driven UI
				</span>
			</div>
			{data.intent && (
				<p style={{ margin: "0 0 12px", color: "#4b5563", fontSize: 13 }}>
					Focus: {data.intent}
				</p>
			)}
			<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
				<div style={{ padding: 12, border: "1px solid #e5e7eb", borderRadius: 8 }}>
					<div style={{ fontSize: 12, color: "#6b7280" }}>Orders</div>
					<div style={{ fontSize: 22, fontWeight: 700 }}>{data.totalOrders ?? 0}</div>
				</div>
				<div style={{ padding: 12, border: "1px solid #e5e7eb", borderRadius: 8 }}>
					<div style={{ fontSize: 12, color: "#6b7280" }}>Units Sold</div>
					<div style={{ fontSize: 22, fontWeight: 700 }}>{data.totalUnits ?? 0}</div>
				</div>
				<div style={{ padding: 12, border: "1px solid #e5e7eb", borderRadius: 8 }}>
					<div style={{ fontSize: 12, color: "#6b7280" }}>Revenue (PKR)</div>
					<div style={{ fontSize: 22, fontWeight: 700 }}>
						{(data.totalRevenuePkr ?? 0).toLocaleString()}
					</div>
				</div>
				<div style={{ padding: 12, border: "1px solid #e5e7eb", borderRadius: 8 }}>
					<div style={{ fontSize: 12, color: "#6b7280" }}>Draft Items</div>
					<div style={{ fontSize: 22, fontWeight: 700 }}>{data.draftItemCount ?? 0}</div>
				</div>
			</div>
			{data.topCustomer && (
				<p style={{ marginTop: 12, fontSize: 13, color: "#374151" }}>
					Top customer: <strong>{data.topCustomer}</strong>
				</p>
			)}
		</div>
	);
}

const rootEl = document.getElementById("root");
if (rootEl) {
	createRoot(rootEl).render(<KpiDashboardApp />);
}
