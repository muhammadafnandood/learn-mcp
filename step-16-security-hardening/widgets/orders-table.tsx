import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { formatPkr, useMcpWidget } from "./host-bridge.ts";
import type { ListOrdersPayload, OrderDetailPayload, OrderSummaryRow } from "./types.ts";

type SortKey = "orderDate" | "totalPkr" | "customerName" | "status";

function statusBadgeClass(status: string): string {
	switch (status.toLowerCase()) {
		case "delivered":
		case "confirmed":
			return "sr-badge sr-badge-delivered";
		case "cancelled":
			return "sr-badge sr-badge-cancelled";
		default:
			return "sr-badge sr-badge-pending";
	}
}

export function OrdersTableWidget() {
	const widget = useMcpWidget<ListOrdersPayload>("StockroomOrdersTable");
	const [extraOrders, setExtraOrders] = useState<OrderSummaryRow[]>([]);
	const [latestCursor, setLatestCursor] = useState<string | null | undefined>(undefined);
	const [latestHasMore, setLatestHasMore] = useState<boolean | undefined>(undefined);
	const [loadingMore, setLoadingMore] = useState(false);
	const [pageError, setPageError] = useState<string | null>(null);

	const [sortKey, setSortKey] = useState<SortKey>("orderDate");
	const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [detail, setDetail] = useState<OrderDetailPayload | null>(null);
	const [loadingDetail, setLoadingDetail] = useState(false);
	const [detailError, setDetailError] = useState<string | null>(null);

	const baseOrders = widget.data?.orders ?? [];
	const allOrders = useMemo(() => {
		const seen = new Set<string>();
		const merged: OrderSummaryRow[] = [];
		for (const row of [...baseOrders, ...extraOrders]) {
			if (seen.has(row.orderId)) continue;
			seen.add(row.orderId);
			merged.push(row);
		}
		return merged;
	}, [baseOrders, extraOrders]);

	const sortedOrders = useMemo(() => {
		const copy = [...allOrders];
		copy.sort((a, b) => {
			let cmp = 0;
			if (sortKey === "totalPkr") {
				cmp = a.totalPkr - b.totalPkr;
			} else {
				cmp = String(a[sortKey]).localeCompare(String(b[sortKey]));
			}
			return sortDir === "asc" ? cmp : -cmp;
		});
		return copy;
	}, [allOrders, sortKey, sortDir]);

	const hasMore = latestHasMore ?? widget.data?.hasMore ?? false;
	const nextCursor = latestCursor !== undefined ? latestCursor : (widget.data?.nextCursor ?? null);

	function toggleSort(key: SortKey) {
		if (sortKey === key) {
			setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
		} else {
			setSortKey(key);
			setSortDir(key === "totalPkr" || key === "orderDate" ? "desc" : "asc");
		}
	}

	async function handleInspectOrder(orderId: string) {
		if (selectedId === orderId && detail) {
			setSelectedId(null);
			setDetail(null);
			setDetailError(null);
			return;
		}
		setSelectedId(orderId);
		setLoadingDetail(true);
		setDetailError(null);
		setDetail(null);
		const res = await widget.callTool<OrderDetailPayload>("get_order", { orderId });
		setLoadingDetail(false);
		if (res.error || !res.data) {
			setDetailError(res.error ?? "Could not load order details.");
			return;
		}
		setDetail(res.data);
	}

	async function handleLoadMore() {
		if (!nextCursor || loadingMore) return;
		setLoadingMore(true);
		setPageError(null);
		const args: Record<string, unknown> = { ...widget.toolInput, cursor: nextCursor };
		const res = await widget.callTool<ListOrdersPayload>("list_orders", args);
		setLoadingMore(false);
		if (res.error || !res.data) {
			setPageError(res.error ?? "Could not load the next page of orders.");
			return;
		}
		setExtraOrders((prev) => [...prev, ...res.data!.orders]);
		setLatestCursor(res.data.nextCursor);
		setLatestHasMore(res.data.hasMore);
	}

	const padding = widget.safeAreaPadding;
	return (
		<div
			className={`sr-root${widget.superseded ? " sr-superseded" : ""}`}
			style={{
				padding: `${padding.top}px ${padding.right}px ${padding.bottom}px ${padding.left}px`,
			}}
		>
			<div className="sr-card" role="region" aria-label="Company Sales Orders">
				<div className="sr-header">
					<div className="sr-title-group">
						<h2 className="sr-title">Sales Orders</h2>
						<p className="sr-subtitle">
							{widget.data?.summary ??
								(widget.isConnected ? "Loading company orders..." : "Connecting to host...")}
						</p>
					</div>
					<div className="sr-controls">
						<button
							type="button"
							className="sr-btn"
							disabled={widget.superseded}
							onClick={() =>
								void widget.sendChatMessage("Open the order entry form so I can create an order.")
							}
						>
							+ New order
						</button>
					</div>
				</div>

				{widget.connectError && (
					<div className="sr-body">
						<div className="sr-alert sr-alert-error" role="alert">
							Connection error: {widget.connectError}
						</div>
					</div>
				)}

				{widget.toolError && (
					<div className="sr-body">
						<div className="sr-alert sr-alert-error" role="alert">
							{widget.toolError}
						</div>
					</div>
				)}

				{widget.isCancelled && (
					<div className="sr-body">
						<div className="sr-empty">Order lookup was cancelled.</div>
					</div>
				)}

				{!widget.toolError && !widget.isCancelled && widget.data && sortedOrders.length === 0 && (
					<div className="sr-body">
						<div className="sr-empty">No orders matched these filters for your company.</div>
					</div>
				)}

				{!widget.toolError && !widget.isCancelled && sortedOrders.length > 0 && (
					<div className="sr-table-wrap">
						<table className="sr-table">
							<thead>
								<tr>
									<th>Order ID</th>
									<th>
										<button
											type="button"
											className="sr-sort-btn"
											onClick={() => toggleSort("orderDate")}
										>
											Date {sortKey === "orderDate" ? (sortDir === "asc" ? "▲" : "▼") : ""}
										</button>
									</th>
									<th>
										<button
											type="button"
											className="sr-sort-btn"
											onClick={() => toggleSort("customerName")}
										>
											Customer {sortKey === "customerName" ? (sortDir === "asc" ? "▲" : "▼") : ""}
										</button>
									</th>
									<th>City</th>
									<th>
										<button
											type="button"
											className="sr-sort-btn"
											onClick={() => toggleSort("status")}
										>
											Status {sortKey === "status" ? (sortDir === "asc" ? "▲" : "▼") : ""}
										</button>
									</th>
									<th className="sr-num">Lines</th>
									<th className="sr-num">
										<button
											type="button"
											className="sr-sort-btn"
											onClick={() => toggleSort("totalPkr")}
										>
											Total {sortKey === "totalPkr" ? (sortDir === "asc" ? "▲" : "▼") : ""}
										</button>
									</th>
								</tr>
							</thead>
							<tbody>
								{sortedOrders.map((order) => (
									<tr key={order.orderId} className="sr-clickable">
										<td>
											<button
												type="button"
												className="sr-row-btn"
												aria-expanded={selectedId === order.orderId}
												onClick={() => void handleInspectOrder(order.orderId)}
											>
												{order.orderId}
											</button>
										</td>
										<td>{order.orderDate}</td>
										<td>{order.customerName}</td>
										<td>{order.city}</td>
										<td>
											<span className={statusBadgeClass(order.status)}>{order.status}</span>
										</td>
										<td className="sr-num">{order.lineCount}</td>
										<td className="sr-num">{formatPkr(order.totalPkr)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}

				{selectedId && (
					<div className="sr-body">
						<div className="sr-detail-panel" aria-live="polite">
							<div className="sr-detail-head">
								<strong>Order {selectedId}</strong>
								<button
									type="button"
									className="sr-btn"
									onClick={() => {
										setSelectedId(null);
										setDetail(null);
										setDetailError(null);
									}}
								>
									Close
								</button>
							</div>
							{loadingDetail && <div className="sr-subtitle">Loading line items...</div>}
							{detailError && (
								<div className="sr-alert sr-alert-error" role="alert">
									{detailError}
								</div>
							)}
							{detail && (
								<>
									<p className="sr-subtitle" style={{ marginBottom: 8 }}>
										{detail.customerName} ({detail.city}) · {detail.orderDate} ·{" "}
										<span className={statusBadgeClass(detail.status)}>{detail.status}</span> ·{" "}
										<strong>{formatPkr(detail.orderTotalPkr)}</strong>
									</p>
									<div className="sr-table-wrap">
										<table className="sr-table">
											<thead>
												<tr>
													<th>#</th>
													<th>SKU</th>
													<th>Product</th>
													<th className="sr-num">Qty</th>
													<th className="sr-num">Unit Price</th>
													<th className="sr-num">Line Total</th>
												</tr>
											</thead>
											<tbody>
												{detail.lines.map((line) => (
													<tr key={line.lineNo}>
														<td>{line.lineNo}</td>
														<td className="sr-mono">{line.productId}</td>
														<td>{line.productName}</td>
														<td className="sr-num">{line.quantity}</td>
														<td className="sr-num">{formatPkr(line.unitPricePkr)}</td>
														<td className="sr-num">{formatPkr(line.lineTotalPkr)}</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								</>
							)}
						</div>
					</div>
				)}

				{pageError && (
					<div className="sr-body">
						<div className="sr-alert sr-alert-error" role="alert">
							{pageError}
						</div>
					</div>
				)}

				<div className="sr-footer">
					<span>
						Showing {sortedOrders.length} order{sortedOrders.length === 1 ? "" : "s"} (click an
						Order ID for line items)
					</span>
					{hasMore && nextCursor && (
						<button
							type="button"
							className="sr-btn"
							disabled={loadingMore}
							onClick={() => void handleLoadMore()}
						>
							{loadingMore ? "Loading..." : "Load more orders"}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}

const mountNode = document.getElementById("root");
if (mountNode) {
	createRoot(mountNode).render(<OrdersTableWidget />);
}
