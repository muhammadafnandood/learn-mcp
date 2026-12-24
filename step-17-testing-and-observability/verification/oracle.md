# Business Oracle (`learn-mcp-step-17`)

- **Browser Driver Choice:** Playwright (local, zero extra cost, deterministic widget & console assertions).
- **Match Rule:** Exact match on `org_id` scoping, integer order/unit counts, and PKR totals rounded to 2 decimal places.

## Business Questions (Seed Data)

1. **Total orders for `alpha`'s seeded workspace:** `16` orders.
2. **Total order items for `alpha`'s seeded workspace:** `23` line items.
3. **Total products in catalog:** `8` products (`SKU-RICE-25KG`, `SKU-OIL-5L`, `SKU-TEA-1KG`, etc.).
4. **Total customers in workspace:** `7` customers (`CUST-KHI`, etc.).
5. **Unit price of `SKU-RICE-25KG`:** `PKR 6,800`.
6. **2x `SKU-RICE-25KG` order total:** `PKR 13,600`.
7. **Top-N ranking (`get_sales_summary` by customer):** returns seeded customers ordered by revenue descending, scoped to signed-in `org_id`.
8. **Date edge (order placed at 00:30 PKT / 19:30 UTC):** stored with UTC date unless caller provides explicit `orderDate`.
9. **Empty result (`list_orders` for non-existent status/customer):** returns `0` orders cleanly without error.
10. **Cross-tenant request (Company B querying Company A's `orderId` / `runId`):** refused / not found (`0` rows via `FORCE ROW LEVEL SECURITY`).
