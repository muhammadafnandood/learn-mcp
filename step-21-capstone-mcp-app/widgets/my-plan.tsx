import React from "react";
import { createRoot } from "react-dom/client";

interface MyPlanProps {
	planName?: string;
	planId?: string;
	usedThisMonth?: number;
	monthlyLimit?: number;
	remaining?: number;
	upgradeUrl?: string | null;
}

function MyPlanApp() {
	const data = (window as unknown as { __MCP_TOOL_OUTPUT__?: MyPlanProps })
		.__MCP_TOOL_OUTPUT__ ?? {};
	const used = data.usedThisMonth ?? 0;
	const limit = Math.max(1, data.monthlyLimit ?? 100);
	const pct = Math.min(100, Math.round((used / limit) * 100));

	return (
		<div style={{ fontFamily: "system-ui, sans-serif", padding: 16 }}>
			<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
				<h2 style={{ margin: 0 }}>Plan: {data.planName ?? "Free"}</h2>
				<span style={{ fontSize: 12, padding: "2px 8px", borderRadius: 999, background: "#e0f2fe", color: "#0369a1" }}>
					{(data.planId ?? "free").toUpperCase()}
				</span>
			</div>
			<p style={{ color: "#4b5563", margin: "8px 0" }}>
				Monthly usage: <strong>{used}</strong> / {limit} calls ({data.remaining ?? limit - used} remaining)
			</p>
			<div style={{ background: "#e5e7eb", borderRadius: 6, height: 10, marginBottom: 12 }}>
				<div style={{ width: `${pct}%`, background: pct > 90 ? "#dc2626" : "#2563eb", height: "100%", borderRadius: 6 }} />
			</div>
			{data.upgradeUrl && (
				<a
					href={data.upgradeUrl}
					target="_blank"
					rel="noopener noreferrer"
					style={{
						display: "inline-block",
						padding: "8px 14px",
						background: "#2563eb",
						color: "#fff",
						borderRadius: 6,
						textDecoration: "none",
						fontSize: 13,
					}}
				>
					Upgrade via Stripe Checkout
				</a>
			)}
		</div>
	);
}

const rootEl = document.getElementById("root");
if (rootEl) {
	createRoot(rootEl).render(<MyPlanApp />);
}
