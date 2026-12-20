# Step 05 notes: Relational Databases and Normal Forms with Neon

Live server: https://learn-mcp-step-05.nainhas080.workers.dev/mcp
Route: FDE Hackathon
Hours: in class 2 · at home 6 · total 8

## What I built and how to run it

Upgraded the Better Auth + Cloudflare D1 MCP server to use **Neon Postgres** (`pg` / node-postgres) as Stockroom's sales system of record, replacing the KV notes tools and `NOTES` binding with numbered SQL migrations (`db/migrations/`) and three read-only, company-scoped sales tools: `describe_schema`, `answer_business_question`, and `compare_designs` (alongside `list_company_members` from Step 04).

```powershell
cd step-05-relational-databases
npm.cmd install
npm.cmd run db:migrate      # apply db/migrations/001..004 to DATABASE_URL
npm.cmd run db:seed -- --org <your-org-id>
npm.cmd run typecheck       # cf workers types && tsc
npm.cmd test                # Vitest in Cloudflare Workers runtime
npm.cmd run test:db         # live Postgres/Neon migration, constraint & query tests
npm.cmd run dev             # local server at http://localhost:5173/mcp
```

## Normal Forms Walkthrough (1NF → 2NF → 3NF)

### 0. Starting point: `staging.flat_sales` (`001_staging_flat_sales.sql`)

A single denormalized spreadsheet table holding 21 order-line rows across 12 months (`2025-11` to `2026-10`) for `demo_org_stockroom`, repeating customer and product columns on every line. Three classic spreadsheet anomalies appear directly in this table:

- **Update anomaly:** `CUST-KHI` (_Karachi Foods_) has `'Karachi'` on five rows and `'Hyderabad'` on `ORD-2026-0810`; `CUST-LHR` (_Lahore Mart_) has `'Lahore'` on four rows and `'Lahore Cantt'` on `ORD-2026-0913`. Updating one row without updating all copies corrupts reports.
- **Insert anomaly:** `order_ref` and `customer_ref` are `NOT NULL`, so Stockroom cannot record a new product or customer before they appear in an order.
- **Delete anomaly:** `CUST-QTA` (_Quetta Mart_) and `SKU-SALT-10KG` (_Himalayan Pink Salt 10kg_) appear in only one row (`ORD-2026-0912`). Deleting that order erases the customer and product completely.

### 1. First Normal Form — `staging.sales_1nf` (`002_first_normal_form.sql`)

- **Rule:** Every cell must hold a single atomic value (no repeating groups or comma-separated lists), and every row needs an explicit primary key.
- **Columns breaking 1NF:** In `ORD-2026-0204` and `ORD-2026-0608`, `product_ref`, `product_name`, `category_name`, `unit_price_raw`, and `quantity_raw` held comma-separated values (e.g. `'SKU-OIL-5L, SKU-SUGAR-50KG'` and `'15, 6'`), forcing quantity and price to be `TEXT` and breaking `SUM()` and foreign keys.
- **Fix:** Expanded multi-value cells into individual rows (21 flat rows → 23 atomic rows) with primary key `(org_id, order_id, line_no)` and typed `NUMERIC(12, 2)` / `INTEGER` columns.

### 2. Second Normal Form — `staging.*_2nf` (`003_second_normal_form.sql`)

- **Rule:** Every non-key column in a table with a composite key `(org_id, order_id, line_no)` must depend on the **whole** key, not part of it.
- **Columns breaking 2NF:**
  - `order_date`, `order_status`, `customer_id`, `customer_name`, `customer_email`, `customer_city`, `customer_phone` depended only on `(org_id, order_id)`.
  - `product_name`, `category_name`, `catalog_price` depended only on `(org_id, product_id)`.
- **Fix:** Split into `staging.orders_2nf`, `staging.products_2nf`, and `staging.order_items_2nf`.

### 3. Third Normal Form — `public.*` (`004_third_normal_form.sql`)

- **Rule:** No non-key column may depend on another non-key column (no transitive dependencies).
- **Columns breaking 3NF:**
  - In `orders_2nf`, `customer_name`, `customer_email`, `customer_city`, and `customer_phone` depended on `customer_id`, not `order_id`.
  - In `products_2nf`, `category_name` was repeated as raw text per product.
- **Fix:** Extracted `public.customers` and `public.categories`, leaving five 3NF tables (`categories`, `customers`, `products`, `orders`, `order_items`), each scoped by `org_id` with composite primary keys `(org_id, ...)` and composite foreign keys `(org_id, ...)` so one company's rows can never point to another company's rows.
- **Deliberate copy on purpose:** `order_items.unit_price` stays on each order line (an intentional break from strict 3NF) so historical invoices stay immutable when `products.catalog_price` increases (e.g. _Super Basmati Rice 25kg_ rising from `6500` to `6800`, _Refined Sugar 50kg_ from `7200` to `7400`, and _Cooking Oil 5L_ from `2750` to `2800`).

## Entity-Relationship Diagram (3NF)

```mermaid
erDiagram
    categories {
        text org_id PK
        text category_id PK
        text name UK
        timestamptz created_at
    }
    customers {
        text org_id PK
        text customer_id PK
        text name
        text email UK
        text city
        text phone
        timestamptz created_at
    }
    products {
        text org_id PK,FK
        text product_id PK
        text category_id FK
        text name UK
        numeric catalog_price
        timestamptz created_at
    }
    orders {
        text org_id PK,FK
        text order_id PK
        text customer_id FK
        date order_date
        text status
        timestamptz created_at
    }
    order_items {
        text org_id PK,FK
        text order_id PK,FK
        int line_no PK
        text product_id FK
        int quantity
        numeric unit_price
    }

    categories ||--o{ products : "categorizes (org_id, category_id)"
    customers ||--o{ orders : "places (org_id, customer_id)"
    orders ||--|{ order_items : "contains (org_id, order_id)"
    products ||--o{ order_items : "sold on (org_id, product_id)"
```

## My decisions

- **Fixed named queries instead of model-written SQL:** `answer_business_question` accepts a strict 10-value Zod enum and always binds `caller.orgId` from the verified token (`$1`), preventing cross-tenant access and arbitrary SQL execution.
- **Per-request `pg.Client` with `error` listener:** Until Step 06 introduces Hyperdrive pooling, `withPgClient` creates one `Client` per request, attaches `client.on("error", ...)` before `connect()`, and closes it in `finally`.

## Client verification

- **Claude (`claude.ai`):**
  - Connector URL: `https://learn-mcp-step-05.nainhas080.workers.dev/mcp` (connected to `dood's Workspace`, org `55cd1280-544a-4fb6-b3f9-1115de7192cd`, role `admin`).
  - Screenshots: [`claude.png`](claude.png), [`claude-2.png`](claude-2.png), [`claude-3-revenue.png`](claude-3-revenue.png), [`claude-4-products-customers.png`](claude-4-products-customers.png), [`claude-5-sheets.png`](claude-5-sheets.png), [`claude-6-compare-cities.png`](claude-6-compare-cities.png).
  - Verified: `describe_schema` (all 5 3NF tables with columns, composite PKs, FKs, check constraints, and `order_items.unit_price` preservation), `answer_business_question` (`top_products`, `monthly_revenue`, `best_customers` totaling `PKR 1,661,900` across 15 non-cancelled orders), and `compare_designs` (`customer_cities` showing `Karachi Foods` Karachi/Hyderabad and `Lahore Mart` Lahore/Lahore Cantt anomalies).
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-05.nainhas080.workers.dev/mcp` (signed into the same `dood's Workspace`, org `55cd1280-544a-4fb6-b3f9-1115de7192cd`).
  - Screenshots: [`chatgpt.png`](chatgpt.png), [`claude-connector.png`](claude-connector.png) (connector status).
  - Verified: `describe_schema` (5 3NF tables + deliberate `order_items.unit_price` preservation), `answer_business_question` (`top_products`: Super Basmati Rice 25kg Rs. 433,000, Refined Sugar 50kg Rs. 307,600, UHT Full Cream Milk 12x1L Rs. 237,600), and `compare_designs` (`customer_cities`: Karachi Foods Karachi/Hyderabad and Lahore Mart Lahore/Lahore Cantt anomalies).

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- What I learned: Maine relational databases, tables aur foreign keys ke bare mein seekha.
- What was hard, and how I got past it: Database relationships samajhna mushkil tha, lekin practice se solve kar liya.
- What I will learn next on your own: Main advanced SQL aur database security mazeed seekhunga.
