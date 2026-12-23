import { type FormEvent, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { formatPkr, useMcpWidget } from "./host-bridge.ts";
import type { CreateOrderResultPayload, OrderFormCatalogPayload } from "./types.ts";

interface LineDraft {
	id: string;
	productId: string;
	quantity: number;
}

let draftSeq = 1;
function nextDraftId(): string {
	draftSeq += 1;
	return `line-${draftSeq}`;
}

export function OrderFormWidget() {
	const widget = useMcpWidget<OrderFormCatalogPayload>("StockroomOrderForm");
	const catalog = widget.data;

	const [customerId, setCustomerId] = useState("");
	const [orderDate, setOrderDate] = useState("");
	const [status, setStatus] = useState<"pending" | "confirmed">("pending");
	const [lines, setLines] = useState<LineDraft[]>([]);
	const [submitting, setSubmitting] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);
	const [created, setCreated] = useState<CreateOrderResultPayload | null>(null);

	useEffect(() => {
		if (!catalog) return;
		if (!customerId && catalog.customers[0]) {
			setCustomerId(catalog.customers[0].customerId);
		}
		if (!orderDate) {
			setOrderDate(catalog.defaultOrderDate);
		}
		if (lines.length === 0 && catalog.products[0]) {
			setLines([{ id: nextDraftId(), productId: catalog.products[0].productId, quantity: 1 }]);
		}
	}, [catalog, customerId, orderDate, lines.length]);

	const productMap = useMemo(() => {
		const map = new Map<string, OrderFormCatalogPayload["products"][number]>();
		for (const p of catalog?.products ?? []) {
			map.set(p.productId, p);
		}
		return map;
	}, [catalog]);

	const estimatedTotal = useMemo(
		() =>
			lines.reduce((sum, line) => {
				const prod = productMap.get(line.productId);
				return sum + (prod ? prod.catalogPricePkr * (Number(line.quantity) || 0) : 0);
			}, 0),
		[lines, productMap],
	);

	function updateLine(id: string, patch: Partial<LineDraft>) {
		setLines((prev) => prev.map((line) => (line.id === id ? { ...line, ...patch } : line)));
	}

	function addLine() {
		if (!catalog?.products.length) return;
		const used = new Set(lines.map((l) => l.productId));
		const nextProd = catalog.products.find((p) => !used.has(p.productId)) ?? catalog.products[0]!;
		setLines((prev) => [
			...prev,
			{ id: nextDraftId(), productId: nextProd.productId, quantity: 1 },
		]);
	}

	function removeLine(id: string) {
		setLines((prev) => (prev.length <= 1 ? prev : prev.filter((l) => l.id !== id)));
	}

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		setFormError(null);
		if (!customerId) {
			setFormError("Please select a customer.");
			return;
		}
		if (lines.length === 0) {
			setFormError("Add at least one product line item.");
			return;
		}
		const seen = new Set<string>();
		for (const line of lines) {
			if (!line.productId) {
				setFormError("Every line item must select a product.");
				return;
			}
			if (seen.has(line.productId)) {
				setFormError(
					`Duplicate product "${line.productId}". Combine quantities into a single line.`,
				);
				return;
			}
			if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 10000) {
				setFormError("Quantities must be whole numbers between 1 and 10,000.");
				return;
			}
			seen.add(line.productId);
		}

		setSubmitting(true);
		// Calls `create_order` through the host so auth, role, and company RLS run on the server.
		const res = await widget.callTool<CreateOrderResultPayload>("create_order", {
			customerId,
			orderDate: orderDate || undefined,
			status,
			items: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
		});
		setSubmitting(false);

		if (res.error || !res.data) {
			setFormError(res.error ?? "Failed to create order.");
			return;
		}
		setCreated(res.data);
	}

	function handleReset() {
		setCreated(null);
		setFormError(null);
		if (catalog?.products[0]) {
			setLines([{ id: nextDraftId(), productId: catalog.products[0].productId, quantity: 1 }]);
		}
	}

	const padding = widget.safeAreaPadding;
	return (
		<div
			className={`sr-root${widget.superseded ? " sr-superseded" : ""}`}
			style={{
				padding: `${padding.top}px ${padding.right}px ${padding.bottom}px ${padding.left}px`,
			}}
		>
			<div className="sr-card" role="region" aria-label="Create Sales Order Form">
				<div className="sr-header">
					<div className="sr-title-group">
						<h2 className="sr-title">Create Sales Order</h2>
						<p className="sr-subtitle">
							{catalog?.summary ??
								(widget.isConnected ? "Loading company catalog..." : "Connecting to host...")}
						</p>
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

					{formError && (
						<div className="sr-alert sr-alert-error" role="alert">
							{formError}
						</div>
					)}

					{created ? (
						<div role="status" aria-live="polite">
							<div className="sr-alert sr-alert-success">
								<strong>Order created:</strong> {created.order.orderId} for{" "}
								{created.order.customerName} ({formatPkr(created.order.orderTotalPkr)}).
							</div>
							<div className="sr-table-wrap" style={{ marginBottom: 12 }}>
								<table className="sr-table">
									<thead>
										<tr>
											<th>SKU</th>
											<th>Product</th>
											<th className="sr-num">Qty</th>
											<th className="sr-num">Unit Price</th>
											<th className="sr-num">Line Total</th>
										</tr>
									</thead>
									<tbody>
										{created.order.lines.map((line) => (
											<tr key={line.lineNo}>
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
							<div className="sr-controls">
								<button type="button" className="sr-btn sr-btn-primary" onClick={handleReset}>
									Create another order
								</button>
								<button
									type="button"
									className="sr-btn"
									disabled={widget.superseded}
									onClick={() =>
										void widget.sendChatMessage(
											`I just created order ${created.order.orderId} for ${created.order.customerName}. Show me the updated orders table.`,
										)
									}
								>
									Show updated orders table
								</button>
							</div>
						</div>
					) : catalog && (catalog.customers.length === 0 || catalog.products.length === 0) ? (
						<div className="sr-empty">
							No customers or products found for your company yet. Seed your company catalog before
							creating orders.
						</div>
					) : catalog ? (
						<form onSubmit={(e) => void handleSubmit(e)}>
							<div className="sr-form-grid">
								<div className="sr-field">
									<label className="sr-label" htmlFor="sr-customer">
										Customer
									</label>
									<select
										id="sr-customer"
										className="sr-select"
										value={customerId}
										onChange={(e) => setCustomerId(e.target.value)}
										required
									>
										{catalog.customers.map((c) => (
											<option key={c.customerId} value={c.customerId}>
												{c.name} ({c.city})
											</option>
										))}
									</select>
								</div>

								<div className="sr-field">
									<label className="sr-label" htmlFor="sr-date">
										Order Date
									</label>
									<input
										id="sr-date"
										type="date"
										className="sr-input"
										value={orderDate}
										onChange={(e) => setOrderDate(e.target.value)}
										required
									/>
								</div>

								<div className="sr-field">
									<label className="sr-label" htmlFor="sr-status">
										Initial Status
									</label>
									<select
										id="sr-status"
										className="sr-select"
										value={status}
										onChange={(e) => setStatus(e.target.value as "pending" | "confirmed")}
									>
										<option value="pending">Pending</option>
										<option value="confirmed">Confirmed</option>
									</select>
								</div>
							</div>

							<div style={{ marginBottom: 10 }}>
								<div
									style={{
										display: "flex",
										justifyContent: "space-between",
										alignItems: "center",
										marginBottom: 6,
									}}
								>
									<span className="sr-label">Line Items (uses live catalog prices)</span>
									<button type="button" className="sr-btn" onClick={addLine}>
										+ Add line
									</button>
								</div>
								{lines.map((line, index) => {
									const prod = productMap.get(line.productId);
									const subtotal = prod ? prod.catalogPricePkr * (Number(line.quantity) || 0) : 0;
									return (
										<div className="sr-line-row" key={line.id}>
											<select
												aria-label={`Product for line ${index + 1}`}
												className="sr-select"
												value={line.productId}
												onChange={(e) => updateLine(line.id, { productId: e.target.value })}
											>
												{catalog.products.map((p) => (
													<option key={p.productId} value={p.productId}>
														{p.name} — {formatPkr(p.catalogPricePkr)}
													</option>
												))}
											</select>
											<input
												aria-label={`Quantity for line ${index + 1}`}
												type="number"
												min={1}
												max={10000}
												step={1}
												className="sr-input"
												value={line.quantity}
												onChange={(e) =>
													updateLine(line.id, {
														quantity: Math.max(1, Number.parseInt(e.target.value || "1", 10)),
													})
												}
											/>
											<div className="sr-line-subtotal">{formatPkr(subtotal)}</div>
											<button
												type="button"
												className="sr-btn sr-btn-danger"
												aria-label={`Remove line ${index + 1}`}
												disabled={lines.length <= 1}
												onClick={() => removeLine(line.id)}
											>
												Remove
											</button>
										</div>
									);
								})}
							</div>

							<div className="sr-footer" style={{ padding: "10px 0 0 0" }}>
								<span>
									Estimated total: <strong>{formatPkr(estimatedTotal)}</strong>
								</span>
								<button
									type="submit"
									className="sr-btn sr-btn-primary"
									disabled={submitting || widget.superseded}
								>
									{submitting ? "Submitting..." : "Create order"}
								</button>
							</div>
						</form>
					) : null}
				</div>
			</div>
		</div>
	);
}

const mountNode = document.getElementById("root");
if (mountNode) {
	createRoot(mountNode).render(<OrderFormWidget />);
}
