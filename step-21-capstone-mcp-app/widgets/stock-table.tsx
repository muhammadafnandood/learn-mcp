import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { formatPkr, useMcpWidget } from "./host-bridge.ts";

interface StockItem {
	productId: string;
	name: string;
	categoryId?: string | null;
	categoryName?: string;
	stockOnHand: number;
	reorderPoint?: number;
	unitPricePkr: number;
	stockValuePkr?: number;
	needsReorder: boolean;
	lastMovementAt?: string | null;
}

interface StockMovementRow {
	movementId: string;
	productId: string;
	productName: string;
	delta: number;
	reason: string;
	createdAt: string;
}

interface ProductDetailData {
	productId: string;
	name: string;
	categoryId: string | null;
	categoryName: string;
	unitPricePkr: number;
	stockOnHand: number;
	reorderPoint: number;
	stockValuePkr: number;
	needsReorder: boolean;
	recentMovements: StockMovementRow[];
}

interface SupplierRow {
	supplierId: string;
	name: string;
	contactEmail: string | null;
	leadTimeDays: number;
	openPoCount: number;
	totalPoValuePkr: number;
}

interface PurchaseOrderRow {
	poId: string;
	supplierId: string;
	supplierName: string;
	status: string;
	totalPkr: number;
	lineCount: number;
	notes: string | null;
	createdAt: string;
	receivedAt: string | null;
}

interface PurchaseOrderDetail {
	poId: string;
	supplierId: string;
	supplierName: string;
	supplierEmail: string | null;
	leadTimeDays: number;
	status: string;
	totalPkr: number;
	notes: string | null;
	createdAt: string;
	receivedAt: string | null;
	items: Array<{
		lineNo: number;
		productId: string;
		productName: string;
		quantity: number;
		unitCostPkr: number;
		lineTotalPkr: number;
		receivedQuantity: number;
	}>;
}

interface AnalyticsData {
	kpis: {
		totalProducts: number;
		totalUnitsOnHand: number;
		totalInventoryValuePkr: number;
		lowStockCount: number;
		outOfStockCount: number;
		openPoCount: number;
		openPoValuePkr: number;
		supplierCount: number;
	};
	categoryBreakdown: Array<{
		categoryName: string;
		productCount: number;
		unitsOnHand: number;
		stockValuePkr: number;
	}>;
	lowStockItems: StockItem[];
}

interface PlanData {
	planId?: string;
	planName?: string;
	plan?: string;
	status?: string;
	monthlyLimit?: number;
	usedThisMonth?: number;
	remaining?: number;
	upgradeUrl?: string | null;
}

interface WorkspaceMeta {
	orgId: string;
	companyName: string;
	role: string;
	userEmail: string;
}

type NavTab = "overview" | "inventory" | "orders" | "suppliers" | "movements" | "billing";

function NavIcon({ tab }: { tab: NavTab }) {
	const props = { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
	switch (tab) {
		case "overview":
			return <svg {...props}><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>;
		case "inventory":
			return <svg {...props}><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>;
		case "orders":
			return <svg {...props}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>;
		case "suppliers":
			return <svg {...props}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>;
		case "movements":
			return <svg {...props}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>;
		case "billing":
			return <svg {...props}><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>;
	}
}

function poBadgeClass(status: string): string {
	switch (status) {
		case "received":
			return "sr-badge sr-badge-delivered";
		case "cancelled":
			return "sr-badge sr-badge-cancelled";
		case "approved":
			return "sr-badge sr-badge-confirmed";
		default:
			return "sr-badge sr-badge-pending";
	}
}

export function StockroomConsoleApp() {
	const widget = useMcpWidget<Record<string, unknown>>("StockroomInventoryConsole");
	const [activeTab, setActiveTab] = useState<NavTab>("overview");
	const [workspace, setWorkspace] = useState<WorkspaceMeta | null>(null);
	const [loading, setLoading] = useState(true);
	const [banner, setBanner] = useState<{ kind: "error" | "success"; text: string } | null>(null);

	const [items, setItems] = useState<StockItem[]>([]);
	const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
	const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRow[]>([]);
	const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
	const [movements, setMovements] = useState<StockMovementRow[]>([]);
	const [plan, setPlan] = useState<PlanData | null>(null);

	const [search, setSearch] = useState("");
	const [lowStockOnly, setLowStockOnly] = useState(false);
	const [categoryFilter, setCategoryFilter] = useState("all");
	const [poStatusFilter, setPoStatusFilter] = useState("all");
	const [darkMode, setDarkMode] = useState(() => document.documentElement.classList.contains("dark"));

	async function handleSignOut() {
		await fetch("/api/auth/sign-out", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			credentials: "same-origin",
			body: "{}",
		}).catch(() => null);
		window.location.assign("/login?next=%2F");
	}

	function toggleTheme() {
		const next = !darkMode;
		setDarkMode(next);
		document.documentElement.classList.toggle("dark", next);
		document.documentElement.classList.toggle("light", !next);
	}

	// Product detail & stock adjustment state
	const [selectedProduct, setSelectedProduct] = useState<ProductDetailData | null>(null);
	const [adjustDelta, setAdjustDelta] = useState<string>("10");
	const [adjustReason, setAdjustReason] = useState<string>("Cycle count adjustment");
	const [adjustReorderPt, setAdjustReorderPt] = useState<string>("");
	const [savingAction, setSavingAction] = useState(false);

	// PO detail & creation state
	const [selectedPo, setSelectedPo] = useState<PurchaseOrderDetail | null>(null);
	const [newPoSupplier, setNewPoSupplier] = useState("");
	const [newPoProduct, setNewPoProduct] = useState("");
	const [newPoQty, setNewPoQty] = useState("25");
	const [newPoNotes, setNewPoNotes] = useState("");

	// Supplier creation state
	const [supName, setSupName] = useState("");
	const [supEmail, setSupEmail] = useState("");
	const [supLead, setSupLead] = useState("3");

	const refreshAll = useCallback(async () => {
		setLoading(true);
		try {
			if (!widget.isConnected) {
				const res = await fetch("/api/app/bootstrap", { credentials: "same-origin" });
				if (res.status === 401) {
					window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
					return;
				}
				const json = (await res.json().catch(() => null)) as {
					ok?: boolean;
					error?: string;
					workspace?: WorkspaceMeta;
					analytics?: AnalyticsData;
					stock?: { items?: StockItem[] };
					purchaseOrders?: { purchaseOrders?: PurchaseOrderRow[] };
					suppliers?: { suppliers?: SupplierRow[] };
					movements?: { movements?: StockMovementRow[] };
					plan?: PlanData;
				} | null;
				if (!res.ok || !json?.ok) {
					setBanner({ kind: "error", text: json?.error ?? "Failed to load Stockroom data." });
					setLoading(false);
					return;
				}
				if (json.workspace) setWorkspace(json.workspace);
				if (json.analytics) setAnalytics(json.analytics);
				if (json.stock?.items) setItems(json.stock.items);
				if (json.purchaseOrders?.purchaseOrders) setPurchaseOrders(json.purchaseOrders.purchaseOrders);
				if (json.suppliers?.suppliers) setSuppliers(json.suppliers.suppliers);
				if (json.movements?.movements) setMovements(json.movements.movements);
				if (json.plan) setPlan(json.plan);
				setLoading(false);
				return;
			}

			const [anRes, stRes, poRes, supRes, movRes, planRes] = await Promise.all([
				widget.callTool<AnalyticsData>("get_inventory_analytics", {}),
				widget.callTool<{ items: StockItem[] }>("list_stock", {}),
				widget.callTool<{ purchaseOrders: PurchaseOrderRow[] }>("list_purchase_orders", {}),
				widget.callTool<{ suppliers: SupplierRow[] }>("list_suppliers", {}),
				widget.callTool<{ movements: StockMovementRow[] }>("list_stock_movements", { limit: 25 }),
				widget.callTool<PlanData>("get_my_plan", {}),
			]);
			if (anRes.data) setAnalytics(anRes.data);
			if (stRes.data?.items) setItems(stRes.data.items);
			if (poRes.data?.purchaseOrders) setPurchaseOrders(poRes.data.purchaseOrders);
			if (supRes.data?.suppliers) setSuppliers(supRes.data.suppliers);
			if (movRes.data?.movements) setMovements(movRes.data.movements);
			if (planRes.data) setPlan(planRes.data);
		} finally {
			setLoading(false);
		}
	}, [widget]);

	useEffect(() => {
		if (widget.data) {
			const payload = widget.data as Record<string, unknown>;
			if (Array.isArray(payload.items)) {
				setItems(payload.items as StockItem[]);
				setActiveTab("inventory");
			}
			if (payload.kpis && typeof payload.kpis === "object") {
				setAnalytics(payload as unknown as AnalyticsData);
				setActiveTab("overview");
			}
			if (Array.isArray(payload.purchaseOrders)) {
				setPurchaseOrders(payload.purchaseOrders as PurchaseOrderRow[]);
				setActiveTab("orders");
			}
			if (Array.isArray(payload.suppliers)) {
				setSuppliers(payload.suppliers as SupplierRow[]);
				setActiveTab("suppliers");
			}
		}
		void refreshAll();
	}, [widget.data, widget.isConnected]);

	useEffect(() => {
		if (!newPoSupplier && suppliers.length > 0) {
			setNewPoSupplier(suppliers[0]!.supplierId);
		}
		if (!newPoProduct && items.length > 0) {
			const low = items.find((i) => i.needsReorder) ?? items[0]!;
			setNewPoProduct(low.productId);
		}
	}, [suppliers, items, newPoSupplier, newPoProduct]);

	const categories = useMemo(() => {
		const set = new Set<string>();
		for (const i of items) {
			set.add(i.categoryName ?? "Uncategorized");
		}
		return Array.from(set).sort();
	}, [items]);

	const filteredItems = useMemo(() => {
		const needle = search.trim().toLowerCase();
		return items.filter((i) => {
			if (lowStockOnly && !i.needsReorder) return false;
			if (categoryFilter !== "all" && (i.categoryName ?? "Uncategorized") !== categoryFilter) {
				return false;
			}
			if (needle) {
				const hay = `${i.productId} ${i.name} ${i.categoryName ?? ""}`.toLowerCase();
				if (!hay.includes(needle)) return false;
			}
			return true;
		});
	}, [items, lowStockOnly, categoryFilter, search]);

	const filteredOrders = useMemo(() => {
		const needle = search.trim().toLowerCase();
		return purchaseOrders.filter((po) => {
			if (poStatusFilter !== "all" && po.status !== poStatusFilter) return false;
			if (needle) {
				const hay = `${po.poId} ${po.supplierName} ${po.notes ?? ""}`.toLowerCase();
				if (!hay.includes(needle)) return false;
			}
			return true;
		});
	}, [purchaseOrders, poStatusFilter, search]);

	async function handleSelectProduct(productId: string) {
		setBanner(null);
		const res = await widget.callTool<ProductDetailData>("get_product_detail", { productId });
		if (res.error || !res.data) {
			setBanner({ kind: "error", text: res.error ?? "Could not load product detail." });
			return;
		}
		setSelectedProduct(res.data);
		setAdjustReorderPt(String(res.data.reorderPoint));
	}

	async function handleAdjustStock(e: React.FormEvent) {
		e.preventDefault();
		if (!selectedProduct) return;
		const delta = Number.parseInt(adjustDelta, 10);
		if (!Number.isFinite(delta) || delta === 0) {
			setBanner({ kind: "error", text: "Enter a non-zero integer adjustment." });
			return;
		}
		setSavingAction(true);
		setBanner(null);
		const reorderPoint = Number.parseInt(adjustReorderPt, 10);
		const res = await widget.callTool<{ stockOnHand: number; movementId: string }>("adjust_stock", {
			productId: selectedProduct.productId,
			delta,
			reason: adjustReason.trim() || "Manual adjustment",
			...(Number.isFinite(reorderPoint) && reorderPoint >= 0 ? { reorderPoint } : {}),
		});
		setSavingAction(false);
		if (res.error || !res.data) {
			setBanner({ kind: "error", text: res.error ?? "Stock adjustment failed." });
			return;
		}
		setBanner({
			kind: "success",
			text: `Recorded ${res.data.movementId}. New stock on hand: ${res.data.stockOnHand}.`,
		});
		await Promise.all([refreshAll(), handleSelectProduct(selectedProduct.productId)]);
	}

	async function handleCreatePo(e: React.FormEvent) {
		e.preventDefault();
		if (!newPoSupplier || !newPoProduct) {
			setBanner({ kind: "error", text: "Select both a supplier and a product." });
			return;
		}
		const quantity = Number.parseInt(newPoQty, 10);
		if (!Number.isFinite(quantity) || quantity < 1) {
			setBanner({ kind: "error", text: "Quantity must be at least 1." });
			return;
		}
		setSavingAction(true);
		setBanner(null);
		const res = await widget.callTool<{ poId: string; totalPkr: number }>("create_purchase_order", {
			supplierId: newPoSupplier,
			productId: newPoProduct,
			quantity,
			notes: newPoNotes.trim() || undefined,
		});
		setSavingAction(false);
		if (res.error || !res.data) {
			setBanner({ kind: "error", text: res.error ?? "Could not create purchase order." });
			return;
		}
		setNewPoNotes("");
		setBanner({
			kind: "success",
			text: `Created PO ${res.data.poId} (${formatPkr(res.data.totalPkr)}).`,
		});
		await refreshAll();
	}

	async function handleInspectPo(poId: string) {
		setBanner(null);
		const res = await widget.callTool<PurchaseOrderDetail>("get_purchase_order", { poId });
		if (res.error || !res.data) {
			setBanner({ kind: "error", text: res.error ?? "Could not load purchase order." });
			return;
		}
		setSelectedPo(res.data);
	}

	async function handleTransitionPo(poId: string, status: "approved" | "received" | "cancelled") {
		setSavingAction(true);
		setBanner(null);
		const res = await widget.callTool<{ poId: string; status: string; stockMovementsCreated: number }>(
			"update_purchase_order_status",
			{ poId, status },
		);
		setSavingAction(false);
		if (res.error || !res.data) {
			setBanner({ kind: "error", text: res.error ?? "Could not update PO status." });
			return;
		}
		setBanner({
			kind: "success",
			text: `PO ${res.data.poId} marked ${res.data.status}${res.data.stockMovementsCreated > 0 ? ` (+${res.data.stockMovementsCreated} stock receipt(s) posted)` : ""}.`,
		});
		await Promise.all([refreshAll(), handleInspectPo(poId)]);
	}

	async function handleCreateSupplier(e: React.FormEvent) {
		e.preventDefault();
		if (!supName.trim()) {
			setBanner({ kind: "error", text: "Supplier name is required." });
			return;
		}
		setSavingAction(true);
		setBanner(null);
		const res = await widget.callTool<{ supplier: SupplierRow }>("create_supplier", {
			name: supName.trim(),
			contactEmail: supEmail.trim() || undefined,
			leadTimeDays: Number.parseInt(supLead, 10) || 3,
		});
		setSavingAction(false);
		if (res.error || !res.data) {
			setBanner({ kind: "error", text: res.error ?? "Could not save supplier." });
			return;
		}
		setSupName("");
		setSupEmail("");
		setBanner({ kind: "success", text: `Saved supplier ${res.data.supplier.name}.` });
		await refreshAll();
	}

	async function handleSeedDemoCatalog() {
		setSavingAction(true);
		setBanner(null);
		const res = await widget.callTool<{ products: number; suppliers: number; purchaseOrders: number }>(
			"seed_demo_catalog",
			{},
		);
		setSavingAction(false);
		if (res.error || !res.data) {
			setBanner({ kind: "error", text: res.error ?? "Could not load sample catalog." });
			return;
		}
		setBanner({
			kind: "success",
			text: `Loaded sample Stockroom catalog (+${res.data.products} SKUs, +${res.data.suppliers} suppliers, +${res.data.purchaseOrders} PO).`,
		});
		await refreshAll();
	}

	function handleQuickReorder(item: StockItem) {
		setNewPoProduct(item.productId);
		const suggested = Math.max(10, (item.reorderPoint ?? 20) * 2 - item.stockOnHand);
		setNewPoQty(String(suggested));
		setNewPoNotes(`Low-stock reorder for ${item.name} (on hand: ${item.stockOnHand})`);
		setActiveTab("orders");
	}

	const kpis = analytics?.kpis ?? {
		totalProducts: items.length,
		totalUnitsOnHand: items.reduce((s, i) => s + i.stockOnHand, 0),
		totalInventoryValuePkr: items.reduce((s, i) => s + i.stockOnHand * i.unitPricePkr, 0),
		lowStockCount: items.filter((i) => i.needsReorder).length,
		outOfStockCount: items.filter((i) => i.stockOnHand <= 0).length,
		openPoCount: purchaseOrders.filter((p) => p.status !== "received" && p.status !== "cancelled").length,
		openPoValuePkr: 0,
		supplierCount: suppliers.length,
	};

	const maxCategoryValue = Math.max(
		1,
		...(analytics?.categoryBreakdown.map((c) => c.stockValuePkr) ?? [1]),
	);

	const healthyCount = Math.max(0, kpis.totalProducts - kpis.lowStockCount);
	const lowOnlyCount = Math.max(0, kpis.lowStockCount - kpis.outOfStockCount);
	const totalSkusSafe = Math.max(1, kpis.totalProducts);
	const healthyPct = Math.round((healthyCount / totalSkusSafe) * 100);
	const lowPct = Math.round((lowOnlyCount / totalSkusSafe) * 100);
	const outPct = Math.max(0, 100 - healthyPct - lowPct);

	const selectedNewProduct = items.find((i) => i.productId === newPoProduct);
	const estimatedPoTotal =
		(selectedNewProduct?.unitPricePkr ?? 0) * (Number.parseInt(newPoQty, 10) || 0);

	const poStatusCounts = useMemo(() => {
		const counts = { draft: 0, submitted: 0, approved: 0, received: 0 };
		for (const po of purchaseOrders) {
			if (po.status in counts) {
				counts[po.status as keyof typeof counts] += 1;
			}
		}
		return counts;
	}, [purchaseOrders]);

	return (
		<div className={`saas-shell ${widget.superseded ? "sr-superseded" : ""}`}>
			<aside className="saas-sidebar">
				<div className="saas-brand">
					<div className="saas-brand-mark">SR</div>
					<div>
						<div style={{ fontWeight: 700, fontSize: 15, color: "#fff" }}>Stockroom</div>
						<div style={{ fontSize: 11, color: "#94a3b8" }}>
							{workspace?.companyName ?? "Inventory & Purchasing"}
						</div>
					</div>
				</div>

				<nav className="saas-nav" aria-label="Main navigation">
					{(
						[
							["overview", "Overview", null],
							["inventory", "Inventory", kpis.lowStockCount > 0 ? kpis.lowStockCount : null],
							["orders", "Purchase Orders", kpis.openPoCount > 0 ? kpis.openPoCount : null],
							["suppliers", "Suppliers", null],
							["movements", "Stock Ledger", null],
							["billing", "Plan & Billing", null],
						] as Array<[NavTab, string, number | null]>
					).map(([id, label, badge]) => (
						<button
							key={id}
							type="button"
							className={`saas-nav-btn ${activeTab === id ? "active" : ""}`}
							onClick={() => setActiveTab(id)}
						>
							<span style={{ display: "flex", alignItems: "center", gap: 9 }}>
								<NavIcon tab={id} />
								<span>{label}</span>
							</span>
							{badge !== null && (
								<span className="sr-badge sr-badge-pending">{badge}</span>
							)}
						</button>
					))}
				</nav>

				<div className="saas-sidebar-footer">
					{workspace ? (
						<>
							<div style={{ fontWeight: 600, color: "#f8fafc", marginBottom: 2 }}>{workspace.userEmail}</div>
							<div>Role: {workspace.role}</div>
							<div style={{ marginTop: 8, display: "flex", gap: 10, alignItems: "center" }}>
								<a href="/select-company?next=%2F" style={{ color: "#38bdf8", textDecoration: "none", fontWeight: 600 }}>
									Switch org
								</a>
								<button
									type="button"
									onClick={() => void handleSignOut()}
									style={{ background: "none", border: 0, padding: 0, color: "#fca5a5", cursor: "pointer", fontSize: 12, fontWeight: 600 }}
								>
									Sign out
								</button>
							</div>
						</>
					) : (
						<div>MCP App Mode ({widget.isConnected ? "Connected" : "Local"})</div>
					)}
				</div>
			</aside>

			<div className="saas-main">
				<header className="saas-topbar">
					<div style={{ display: "flex", alignItems: "center", gap: 10, flex: "1 1 260px" }}>
						<input
							type="search"
							className="saas-input"
							style={{ width: "100%", maxWidth: 340 }}
							placeholder="Search SKU, product, supplier, or PO..."
							value={search}
							onChange={(e) => setSearch(e.target.value)}
						/>
						<button type="button" className="saas-btn" onClick={() => void refreshAll()}>
							{loading ? "Syncing..." : "Refresh"}
						</button>
					</div>
					<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
						<button type="button" className="saas-btn" onClick={toggleTheme} title="Toggle Light/Dark Theme">
							{darkMode ? "Light" : "Dark"}
						</button>
						<span className="sr-badge sr-badge-confirmed">
							{(plan?.planName ?? plan?.planId ?? plan?.plan) ? `${(plan?.planName ?? plan?.planId ?? plan?.plan)!.toUpperCase()} PLAN` : "LIVE NEON RLS"}
						</span>
						<button
							type="button"
							className="saas-btn saas-btn-primary"
							onClick={() => setActiveTab("orders")}
						>
							+ New PO
						</button>
					</div>
				</header>

				<main className="saas-content">
					{!loading && (items.length === 0 || suppliers.length === 0) && (
						<div className="saas-hero-empty">
							<div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>
								Your workspace is ready — load sample Stockroom data in 1 click
							</div>
							<div style={{ fontSize: 12.5, color: "var(--sr-muted)", marginBottom: 12 }}>
								Populate 8 wholesale grocery SKUs, 3 suppliers, stock movements, and an initial purchase order into your Neon Postgres workspace.
							</div>
							<button
								type="button"
								className="saas-btn saas-btn-primary"
								disabled={savingAction}
								onClick={() => void handleSeedDemoCatalog()}
							>
								{savingAction ? "Loading Sample Catalog..." : "Load Sample Stockroom Catalog"}
							</button>
						</div>
					)}
					{banner && (
						<div
							className={banner.kind === "error" ? "sr-error-banner" : "sr-badge sr-badge-delivered"}
							style={{ padding: "10px 14px", borderRadius: 8, fontSize: 13 }}
						>
							{banner.text}
						</div>
					)}

					{activeTab === "overview" && (
						<>
							<div className="saas-kpi-grid">
								<div className="saas-kpi-card">
									<div className="saas-kpi-label">Total Products</div>
									<div className="saas-kpi-value">{kpis.totalProducts}</div>
								</div>
								<div className="saas-kpi-card kpi-cyan">
									<div className="saas-kpi-label">Units On Hand</div>
									<div className="saas-kpi-value">{kpis.totalUnitsOnHand.toLocaleString()}</div>
								</div>
								<div className="saas-kpi-card kpi-emerald">
									<div className="saas-kpi-label">Inventory Valuation</div>
									<div className="saas-kpi-value">{formatPkr(kpis.totalInventoryValuePkr)}</div>
								</div>
								<div className="saas-kpi-card kpi-amber">
									<div className="saas-kpi-label">Low-Stock Alerts</div>
									<div className="saas-kpi-value" style={{ color: kpis.lowStockCount > 0 ? "var(--sr-warn)" : "var(--sr-success)" }}>
										{kpis.lowStockCount}
									</div>
								</div>
								<div className="saas-kpi-card kpi-indigo">
									<div className="saas-kpi-label">Open Purchase Orders</div>
									<div className="saas-kpi-value">{kpis.openPoCount}</div>
								</div>
								<div className="saas-kpi-card kpi-violet">
									<div className="saas-kpi-label">Active Suppliers</div>
									<div className="saas-kpi-value">{kpis.supplierCount}</div>
								</div>
							</div>

							<div className="saas-split">
								<section className="saas-panel">
									<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
										<h3 style={{ margin: 0, fontSize: 15 }}>Low-Stock Reorder Queue</h3>
										<button type="button" className="saas-btn" onClick={() => setActiveTab("inventory")}>
											View All Stock
										</button>
									</div>
									{items.filter((i) => i.needsReorder).length === 0 ? (
										<div className="sr-empty">All SKUs are above their reorder points.</div>
									) : (
										<table className="saas-table">
											<thead>
												<tr>
													<th>Product</th>
													<th>On Hand</th>
													<th>Reorder Pt</th>
													<th>Action</th>
												</tr>
											</thead>
											<tbody>
												{items
													.filter((i) => i.needsReorder)
													.slice(0, 6)
													.map((item) => (
														<tr key={item.productId}>
															<td>
																<div style={{ fontWeight: 600 }}>{item.name}</div>
																<div style={{ fontSize: 11, color: "var(--sr-muted)" }}>{item.productId}</div>
															</td>
															<td>
																<span className="sr-badge sr-badge-pending">{item.stockOnHand}</span>
															</td>
															<td>{item.reorderPoint ?? 20}</td>
															<td>
																<button
																	type="button"
																	className="saas-btn saas-btn-primary"
																	onClick={() => handleQuickReorder(item)}
																>
																	Reorder
																</button>
															</td>
														</tr>
													))}
											</tbody>
										</table>
									)}
								</section>

								<section className="saas-panel">
									<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
										<h3 style={{ margin: 0, fontSize: 15 }}>Inventory Health & Valuation</h3>
										<span style={{ fontSize: 12, color: "var(--sr-muted)" }}>{healthyPct}% healthy</span>
									</div>

									<div style={{ display: "flex", alignItems: "center", gap: 18, marginBottom: 16, paddingBottom: 14, borderBottom: "1px solid var(--sr-border-subtle)" }}>
										<svg width="84" height="84" viewBox="0 0 36 36" style={{ flexShrink: 0 }}>
											<circle cx="18" cy="18" r="15.915" fill="none" stroke="var(--sr-border-subtle)" strokeWidth="3.5" />
											<circle
												cx="18"
												cy="18"
												r="15.915"
												fill="none"
												stroke="#10b981"
												strokeWidth="3.5"
												strokeDasharray={`${healthyPct} ${100 - healthyPct}`}
												strokeDashoffset="25"
											/>
											<circle
												cx="18"
												cy="18"
												r="15.915"
												fill="none"
												stroke="#f59e0b"
												strokeWidth="3.5"
												strokeDasharray={`${lowPct} ${100 - lowPct}`}
												strokeDashoffset={String(25 - healthyPct)}
											/>
											<text x="18" y="20" textAnchor="middle" fontSize="7" fontWeight="700" fill="currentColor">
												{kpis.totalProducts}
											</text>
										</svg>
										<div style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5 }}>
											<div><span style={{ color: "#10b981", fontWeight: 700 }}>●</span> Healthy: <strong>{healthyCount}</strong> ({healthyPct}%)</div>
											<div><span style={{ color: "#f59e0b", fontWeight: 700 }}>●</span> Low Stock: <strong>{lowOnlyCount}</strong> ({lowPct}%)</div>
											<div><span style={{ color: "#ef4444", fontWeight: 700 }}>●</span> Out of Stock: <strong>{kpis.outOfStockCount}</strong> ({outPct}%)</div>
										</div>
									</div>

									<div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginBottom: 14 }}>
										{(["draft", "submitted", "approved", "received"] as const).map((st) => (
											<button
												key={st}
												type="button"
												className="saas-btn"
												style={{ padding: "6px 8px", textAlign: "center" }}
												onClick={() => {
													setPoStatusFilter(st);
													setActiveTab("orders");
												}}
											>
												<div style={{ fontSize: 15, fontWeight: 700 }}>{poStatusCounts[st]}</div>
												<div style={{ fontSize: 10.5, textTransform: "capitalize", color: "var(--sr-muted)" }}>{st}</div>
											</button>
										))}
									</div>

									{analytics?.categoryBreakdown.length ? (
										<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
											{analytics.categoryBreakdown.map((cat) => (
												<div key={cat.categoryName}>
													<div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 4 }}>
														<span style={{ fontWeight: 600 }}>{cat.categoryName}</span>
														<span>{formatPkr(cat.stockValuePkr)} ({cat.unitsOnHand} units)</span>
													</div>
													<div className="saas-bar-track">
														<div
															className="saas-bar-fill"
															style={{ width: `${Math.max(4, Math.round((cat.stockValuePkr / maxCategoryValue) * 100))}%` }}
														/>
													</div>
												</div>
											))}
										</div>
									) : (
										<div className="sr-empty">No category inventory data yet.</div>
									)}
								</section>
							</div>
						</>
					)}

					{activeTab === "inventory" && (
						<div className="saas-split">
							<section className="saas-panel">
								<div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
									<h3 style={{ margin: 0, fontSize: 15 }}>Products & Stock Levels ({filteredItems.length})</h3>
									<div style={{ display: "flex", gap: 8, alignItems: "center" }}>
										<select
											className="saas-select"
											value={categoryFilter}
											onChange={(e) => setCategoryFilter(e.target.value)}
										>
											<option value="all">All Categories</option>
											{categories.map((c) => (
												<option key={c} value={c}>{c}</option>
											))}
										</select>
										<label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12.5, cursor: "pointer" }}>
											<input
												type="checkbox"
												checked={lowStockOnly}
												onChange={(e) => setLowStockOnly(e.target.checked)}
											/>
											Low stock only
										</label>
									</div>
								</div>

								{filteredItems.length === 0 ? (
									<div className="sr-empty">No products match your current filters.</div>
								) : (
									<div style={{ overflowX: "auto" }}>
										<table className="saas-table">
											<thead>
												<tr>
													<th>SKU</th>
													<th>Product</th>
													<th>Category</th>
													<th>On Hand</th>
													<th>Unit Price</th>
													<th>Status</th>
													<th></th>
												</tr>
											</thead>
											<tbody>
												{filteredItems.map((item) => (
													<tr key={item.productId}>
														<td style={{ fontFamily: "var(--sr-mono)" }}>{item.productId}</td>
														<td style={{ fontWeight: 600 }}>{item.name}</td>
														<td>{item.categoryName ?? "Uncategorized"}</td>
														<td>
															<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
																<span style={{ minWidth: 26, fontWeight: 600 }}>{item.stockOnHand}</span>
																<div className="saas-bar-track" style={{ width: 54 }}>
																	<div
																		className="saas-bar-fill"
																		style={{
																			width: `${Math.min(100, Math.max(6, Math.round((item.stockOnHand / Math.max(1, (item.reorderPoint ?? 20) * 2)) * 100)))}%`,
																			background: item.needsReorder ? "#f59e0b" : "#10b981",
																		}}
																	/>
																</div>
															</div>
														</td>
														<td>{formatPkr(item.unitPricePkr)}</td>
														<td>
															<span className={item.needsReorder ? "sr-badge sr-badge-pending" : "sr-badge sr-badge-delivered"}>
																{item.needsReorder ? "Low Stock" : "Healthy"}
															</span>
														</td>
														<td style={{ display: "flex", gap: 6 }}>
															<button
																type="button"
																className="saas-btn"
																onClick={() => void handleSelectProduct(item.productId)}
															>
																Inspect
															</button>
															{item.needsReorder && (
																<button
																	type="button"
																	className="saas-btn saas-btn-primary"
																	onClick={() => handleQuickReorder(item)}
																>
																	Reorder
																</button>
															)}
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								)}
							</section>

							<section className="saas-panel">
								<h3 style={{ margin: "0 0 10px", fontSize: 15 }}>
									{selectedProduct ? `SKU: ${selectedProduct.name}` : "Product Inspector & Stock Adjustment"}
								</h3>
								{!selectedProduct ? (
									<div className="sr-empty">Select any product ("Inspect") to view stock movements and record adjustments.</div>
								) : (
									<div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
										<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 12.5 }}>
											<div><strong>On Hand:</strong> {selectedProduct.stockOnHand}</div>
											<div><strong>Reorder Pt:</strong> {selectedProduct.reorderPoint}</div>
											<div><strong>Unit Price:</strong> {formatPkr(selectedProduct.unitPricePkr)}</div>
											<div><strong>Value:</strong> {formatPkr(selectedProduct.stockValuePkr)}</div>
										</div>

										<form onSubmit={(e) => void handleAdjustStock(e)} style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--sr-border-subtle)", paddingTop: 12 }}>
											<div style={{ fontWeight: 600, fontSize: 13 }}>Adjust Stock Quantity</div>
											<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
												<label style={{ fontSize: 12 }}>
													Delta (+ / -)
													<input
														type="number"
														className="saas-input"
														style={{ width: "100%", marginTop: 4 }}
														value={adjustDelta}
														onChange={(e) => setAdjustDelta(e.target.value)}
													/>
												</label>
												<label style={{ fontSize: 12 }}>
													Reorder Point
													<input
														type="number"
														min={0}
														className="saas-input"
														style={{ width: "100%", marginTop: 4 }}
														value={adjustReorderPt}
														onChange={(e) => setAdjustReorderPt(e.target.value)}
													/>
												</label>
											</div>
											<label style={{ fontSize: 12 }}>
												Reason
												<input
													type="text"
													className="saas-input"
													style={{ width: "100%", marginTop: 4 }}
													value={adjustReason}
													onChange={(e) => setAdjustReason(e.target.value)}
												/>
											</label>
											<button type="submit" className="saas-btn saas-btn-primary" disabled={savingAction}>
												{savingAction ? "Saving..." : "Post Stock Movement"}
											</button>
										</form>

										<div style={{ borderTop: "1px solid var(--sr-border-subtle)", paddingTop: 10 }}>
											<div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 6 }}>Recent Movements</div>
											{selectedProduct.recentMovements.length === 0 ? (
												<div style={{ fontSize: 12, color: "var(--sr-muted)" }}>No movements recorded yet.</div>
											) : (
												<div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 200, overflowY: "auto" }}>
													{selectedProduct.recentMovements.map((m) => (
														<div key={m.movementId} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "6px 8px", borderRadius: 6, background: "var(--sr-surface)" }}>
															<div>
																<div style={{ fontWeight: 600 }}>{m.reason}</div>
																<div style={{ color: "var(--sr-muted)", fontSize: 11 }}>{new Date(m.createdAt).toLocaleString()}</div>
															</div>
															<span style={{ fontWeight: 700, color: m.delta >= 0 ? "var(--sr-success)" : "var(--sr-danger)" }}>
																{m.delta > 0 ? `+${m.delta}` : m.delta}
															</span>
														</div>
													))}
												</div>
											)}
										</div>
									</div>
								)}
							</section>
						</div>
					)}

					{activeTab === "orders" && (
						<div className="saas-split">
							<section className="saas-panel">
								<div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
									<h3 style={{ margin: 0, fontSize: 15 }}>Purchase Orders ({filteredOrders.length})</h3>
									<select
										className="saas-select"
										value={poStatusFilter}
										onChange={(e) => setPoStatusFilter(e.target.value)}
									>
										<option value="all">All Statuses</option>
										<option value="draft">Draft</option>
										<option value="submitted">Submitted</option>
										<option value="approved">Approved</option>
										<option value="received">Received</option>
										<option value="cancelled">Cancelled</option>
									</select>
								</div>

								{filteredOrders.length === 0 ? (
									<div className="sr-empty">No purchase orders found. Create one on the right.</div>
								) : (
									<div style={{ overflowX: "auto" }}>
										<table className="saas-table">
											<thead>
												<tr>
													<th>PO ID</th>
													<th>Supplier</th>
													<th>Lines</th>
													<th>Total</th>
													<th>Status</th>
													<th></th>
												</tr>
											</thead>
											<tbody>
												{filteredOrders.map((po) => (
													<tr key={po.poId}>
														<td style={{ fontFamily: "var(--sr-mono)", fontWeight: 600 }}>{po.poId}</td>
														<td>{po.supplierName}</td>
														<td>{po.lineCount}</td>
														<td>{formatPkr(po.totalPkr)}</td>
														<td><span className={poBadgeClass(po.status)}>{po.status}</span></td>
														<td>
															<button type="button" className="saas-btn" onClick={() => void handleInspectPo(po.poId)}>
																Manage
															</button>
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								)}
							</section>

							<div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
								<section className="saas-panel">
									<h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Create Purchase Order</h3>
									{suppliers.length === 0 || items.length === 0 ? (
										<div style={{ fontSize: 12.5, color: "var(--sr-muted)", display: "flex", flexDirection: "column", gap: 10 }}>
											<div>
												{suppliers.length === 0 && items.length === 0
													? "Your workspace has no suppliers or products yet."
													: suppliers.length === 0
														? "Add at least one supplier before creating a purchase order."
														: "No products found in inventory yet."}
											</div>
											<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
												<button
													type="button"
													className="saas-btn saas-btn-primary"
													disabled={savingAction}
													onClick={() => void handleSeedDemoCatalog()}
												>
													{savingAction ? "Loading..." : "Load Sample Catalog"}
												</button>
												{suppliers.length === 0 && (
													<button type="button" className="saas-btn" onClick={() => setActiveTab("suppliers")}>
														+ Add Supplier
													</button>
												)}
											</div>
										</div>
									) : (
									<form onSubmit={(e) => void handleCreatePo(e)} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
										<label style={{ fontSize: 12 }}>
											Supplier
											<select
												className="saas-select"
												style={{ width: "100%", marginTop: 4 }}
												value={newPoSupplier}
												onChange={(e) => setNewPoSupplier(e.target.value)}
											>
												{suppliers.map((s) => (
													<option key={s.supplierId} value={s.supplierId}>
														{s.name} ({s.leadTimeDays}d lead)
													</option>
												))}
											</select>
										</label>
										<label style={{ fontSize: 12 }}>
											Product
											<select
												className="saas-select"
												style={{ width: "100%", marginTop: 4 }}
												value={newPoProduct}
												onChange={(e) => setNewPoProduct(e.target.value)}
											>
												{items.map((i) => (
													<option key={i.productId} value={i.productId}>
														{i.name} ({i.stockOnHand} on hand)
													</option>
												))}
											</select>
										</label>
										<label style={{ fontSize: 12 }}>
											Quantity
											<input
												type="number"
												min={1}
												max={10000}
												className="saas-input"
												style={{ width: "100%", marginTop: 4 }}
												value={newPoQty}
												onChange={(e) => setNewPoQty(e.target.value)}
											/>
										</label>
										<label style={{ fontSize: 12 }}>
											Notes
											<input
												type="text"
												className="saas-input"
												style={{ width: "100%", marginTop: 4 }}
												placeholder="Optional delivery or batch instructions"
												value={newPoNotes}
												onChange={(e) => setNewPoNotes(e.target.value)}
											/>
										</label>
										{estimatedPoTotal > 0 && (
											<div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, padding: "8px 10px", borderRadius: 8, background: "var(--sr-surface)" }}>
												<span style={{ color: "var(--sr-muted)" }}>Estimated PO Total</span>
												<strong>{formatPkr(estimatedPoTotal)}</strong>
											</div>
										)}
										<button type="submit" className="saas-btn saas-btn-primary" disabled={savingAction || suppliers.length === 0}>
											{savingAction ? "Submitting..." : "Submit Purchase Order"}
										</button>
									</form>
									)}
								</section>

								{selectedPo && (
									<section className="saas-panel">
										<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
											<h3 style={{ margin: 0, fontSize: 14 }}>{selectedPo.poId}</h3>
											<span className={poBadgeClass(selectedPo.status)}>{selectedPo.status}</span>
										</div>
										<div style={{ fontSize: 12.5, color: "var(--sr-muted)", marginBottom: 10 }}>
											Supplier: <strong>{selectedPo.supplierName}</strong> · Total: <strong>{formatPkr(selectedPo.totalPkr)}</strong>
										</div>
										<table className="saas-table" style={{ marginBottom: 12 }}>
											<thead>
												<tr>
													<th>Product</th>
													<th>Qty</th>
													<th>Line Total</th>
												</tr>
											</thead>
											<tbody>
												{selectedPo.items.map((line) => (
													<tr key={line.lineNo}>
														<td>{line.productName}</td>
														<td>{line.quantity}</td>
														<td>{formatPkr(line.lineTotalPkr)}</td>
													</tr>
												))}
											</tbody>
										</table>
										{selectedPo.status !== "received" && selectedPo.status !== "cancelled" && (
											<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
												{selectedPo.status !== "approved" && (
													<button
														type="button"
														className="saas-btn"
														disabled={savingAction}
														onClick={() => void handleTransitionPo(selectedPo.poId, "approved")}
													>
														Approve PO
													</button>
												)}
												<button
													type="button"
													className="saas-btn saas-btn-primary"
													disabled={savingAction}
													onClick={() => void handleTransitionPo(selectedPo.poId, "received")}
												>
													Receive Stock
												</button>
												<button
													type="button"
													className="saas-btn"
													disabled={savingAction}
													onClick={() => void handleTransitionPo(selectedPo.poId, "cancelled")}
												>
													Cancel
												</button>
											</div>
										)}
									</section>
								)}
							</div>
						</div>
					)}

					{activeTab === "suppliers" && (
						<div className="saas-split">
							<section className="saas-panel">
								<h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Suppliers ({suppliers.length})</h3>
								{suppliers.length === 0 ? (
									<div className="sr-empty">No suppliers registered yet. Add one on the right.</div>
								) : (
									<table className="saas-table">
										<thead>
											<tr>
												<th>ID</th>
												<th>Name</th>
												<th>Email</th>
												<th>Lead Time</th>
												<th>Open POs</th>
												<th>Total Spend</th>
											</tr>
										</thead>
										<tbody>
											{suppliers.map((s) => (
												<tr key={s.supplierId}>
													<td style={{ fontFamily: "var(--sr-mono)" }}>{s.supplierId}</td>
													<td style={{ fontWeight: 600 }}>{s.name}</td>
													<td>{s.contactEmail ?? "—"}</td>
													<td>{s.leadTimeDays} days</td>
													<td>{s.openPoCount}</td>
													<td>{formatPkr(s.totalPoValuePkr)}</td>
												</tr>
											))}
										</tbody>
									</table>
								)}
							</section>

							<section className="saas-panel">
								<h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Add Supplier</h3>
								<form onSubmit={(e) => void handleCreateSupplier(e)} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
									<label style={{ fontSize: 12 }}>
										Supplier Name
										<input
											type="text"
											required
											className="saas-input"
											style={{ width: "100%", marginTop: 4 }}
											placeholder="e.g. Crescent Packaging Ltd"
											value={supName}
											onChange={(e) => setSupName(e.target.value)}
										/>
									</label>
									<label style={{ fontSize: 12 }}>
										Contact Email
										<input
											type="email"
											className="saas-input"
											style={{ width: "100%", marginTop: 4 }}
											placeholder="orders@supplier.pk"
											value={supEmail}
											onChange={(e) => setSupEmail(e.target.value)}
										/>
									</label>
									<label style={{ fontSize: 12 }}>
										Lead Time (days)
										<input
											type="number"
											min={1}
											max={90}
											className="saas-input"
											style={{ width: "100%", marginTop: 4 }}
											value={supLead}
											onChange={(e) => setSupLead(e.target.value)}
										/>
									</label>
									<button type="submit" className="saas-btn saas-btn-primary" disabled={savingAction}>
										{savingAction ? "Saving..." : "Save Supplier"}
									</button>
								</form>
							</section>
						</div>
					)}

					{activeTab === "movements" && (
						<section className="saas-panel">
							<h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Stock Movement Ledger ({movements.length})</h3>
							{movements.length === 0 ? (
								<div className="sr-empty">No stock movements recorded yet.</div>
							) : (
								<table className="saas-table">
									<thead>
										<tr>
											<th>Movement ID</th>
											<th>Product</th>
											<th>Delta</th>
											<th>Reason</th>
											<th>Timestamp</th>
										</tr>
									</thead>
									<tbody>
										{movements.map((m) => (
											<tr key={m.movementId}>
												<td style={{ fontFamily: "var(--sr-mono)" }}>{m.movementId}</td>
												<td>{m.productName} ({m.productId})</td>
												<td style={{ fontWeight: 700, color: m.delta >= 0 ? "var(--sr-success)" : "var(--sr-danger)" }}>
													{m.delta > 0 ? `+${m.delta}` : m.delta}
												</td>
												<td>{m.reason}</td>
												<td>{new Date(m.createdAt).toLocaleString()}</td>
											</tr>
										))}
									</tbody>
								</table>
							)}
						</section>
					)}

					{activeTab === "billing" && (
						<section className="saas-panel">
							<h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Subscription & Monthly Usage</h3>
							<div className="saas-kpi-grid" style={{ marginBottom: 14 }}>
								<div className="saas-kpi-card">
									<div className="saas-kpi-label">Current Plan</div>
									<div className="saas-kpi-value" style={{ textTransform: "capitalize" }}>
										{plan?.planName ?? plan?.planId ?? plan?.plan ?? "Free"}
									</div>
								</div>
								<div className="saas-kpi-card">
									<div className="saas-kpi-label">Used This Month</div>
									<div className="saas-kpi-value">{plan?.usedThisMonth ?? 0}</div>
								</div>
								<div className="saas-kpi-card">
									<div className="saas-kpi-label">Monthly Limit</div>
									<div className="saas-kpi-value">{plan?.monthlyLimit ?? 100}</div>
								</div>
								<div className="saas-kpi-card">
									<div className="saas-kpi-label">Remaining</div>
									<div className="saas-kpi-value">{plan?.remaining ?? 100}</div>
								</div>
							</div>
							{plan?.upgradeUrl && !plan.upgradeUrl.includes("/pay/stockroom-") ? (
								<a
									href={plan.upgradeUrl}
									target="_blank"
									rel="noreferrer"
									className="saas-btn saas-btn-primary"
									style={{ display: "inline-block", textDecoration: "none" }}
								>
									Upgrade via Stripe Checkout ($49/mo)
								</a>
							) : (
								<div className="sr-error-banner" style={{ padding: "10px 14px", borderRadius: 8, fontSize: 12.5 }}>
									Stripe Checkout is in placeholder mode. To enable live test payments, create a Stripe Test Payment Link and set <code>STRIPE_PRO_CHECKOUT_URL</code> in <code>.dev.vars</code> (or Cloudflare secrets).
								</div>
							)}
						</section>
					)}
				</main>
			</div>
		</div>
	);
}

const rootEl = document.getElementById("root");
if (rootEl) {
	createRoot(rootEl).render(<StockroomConsoleApp />);
}
