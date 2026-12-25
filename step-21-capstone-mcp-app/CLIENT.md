# Client Handover & Proposal — Stockroom Inventory

## 1. Discovery Summary
- **Client:** Stockroom Distributors (wholesale FMCG & grocery inventory + purchasing).
- **Pain point:** Staff and managers want to check stock levels, spot low-stock SKUs, and raise purchase orders directly in Claude or ChatGPT without switching to a separate ERP portal.

## 2. Proposed Scope & Pricing
- **In Scope:** Multi-tenant OAuth sign-in (`admin` & `member`), 3NF inventory/supplier/PO schema in Neon with `FORCE ROW LEVEL SECURITY`, `list_stock` + `StockTable` widget, `create_purchase_order`, durable draft orders (DO), semantic policy search (`pgvector`), and Stripe plan metering.
- **Out of Scope:** Direct bank payouts, custom mobile app, or multi-warehouse EDI integrations.
- **Price:** **$49 / month per company** (covers Cloudflare Workers + DO + Neon Postgres serverless compute with healthy margin; Free tier capped at 100 calls/month).

## 3. Client Acceptance Tests
1. [x] **Stock check:** "Show current stock levels" renders `StockTable` scoped to signed-in company (`list_stock`).
2. [x] **Cross-tenant isolation:** Calling `create_purchase_order` with another company's `supplierId` returns `Supplier "..." was not found for your company`.
3. [x] **Plan & usage visibility:** `get_my_plan` returns current plan, monthly usage, and external Stripe Checkout link.
4. [x] **Untrusted input safety:** Supplier/PO notes containing injected instructions cannot trigger unapproved writes.
5. [x] **Graceful fallback:** Both Claude and ChatGPT receive structured JSON alongside `ui://` widgets.
