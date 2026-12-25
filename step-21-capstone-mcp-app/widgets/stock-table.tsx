import React from "react";
import { createRoot } from "react-dom/client";

interface StockItem {
	productId: string;
	name: string;
	stockOnHand: number;
	unitPricePkr: number;
	needsReorder: boolean;
}

interface StockTableProps {
	items?: StockItem[];
	lowStockCount?: number;
}

function StockTableApp() {
	const data = (window as unknown as { __MCP_TOOL_OUTPUT__?: StockTableProps })
		.__MCP_TOOL_OUTPUT__ ?? {};
	const items = data.items ?? [];

	return (
		<div style={{ fontFamily: "system-ui, sans-serif", padding: 16 }}>
			<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
				<h2 style={{ margin: 0 }}>Stockroom Inventory</h2>
				<span style={{ fontSize: 12, padding: "2px 8px", borderRadius: 999, background: "#fef3c7", color: "#92400e" }}>
					{data.lowStockCount ?? 0} low stock
				</span>
			</div>
			<table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
				<thead>
					<tr style={{ borderBottom: "1px solid #e5e7eb", textAlign: "left" }}>
						<th style={{ padding: 6 }}>SKU</th>
						<th style={{ padding: 6 }}>Product</th>
						<th style={{ padding: 6 }}>On Hand</th>
						<th style={{ padding: 6 }}>Unit Price</th>
						<th style={{ padding: 6 }}>Status</th>
					</tr>
				</thead>
				<tbody>
					{items.map((item) => (
						<tr key={item.productId} style={{ borderBottom: "1px solid #f3f4f6" }}>
							<td style={{ padding: 6, fontFamily: "monospace" }}>{item.productId}</td>
							<td style={{ padding: 6 }}>{item.name}</td>
							<td style={{ padding: 6 }}>{item.stockOnHand}</td>
							<td style={{ padding: 6 }}>PKR {item.unitPricePkr.toLocaleString()}</td>
							<td style={{ padding: 6 }}>
								{item.needsReorder ? "Reorder needed" : "OK"}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

const rootEl = document.getElementById("root");
if (rootEl) {
	createRoot(rootEl).render(<StockTableApp />);
}
