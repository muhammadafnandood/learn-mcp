# Business Oracle (`learn-mcp-step-17`)

> **Important (your design call):** Per [docs/agentic-app-verification.md](../docs/agentic-app-verification.md), work out every **Oracle Answer** yourself using plain SQL on your `step-17` Neon branch or a spreadsheet of the seed rows — **never** from the server's code. No oracle answer has been pre-computed here.

## Chosen Match Rule & Browser Driver

- **Match rule:** `<!-- e.g. Money exact to the PKR rupee (0 tolerance); rankings exact SKU order; cross-tenant must return empty/refused with zero leaked rows. -->`
- **Browser driver (Level 3):** `<!-- Choose one: Claude in Chrome | chrome-devtools-mcp | Playwright + basic-host, and explain why. -->`

## Oracle Cases (10 questions covering money total, top-N, date edge, empty result, and cross-tenant)

| ID | Category | Asked As | Question | Tool | Oracle Answer (compute yourself!) | How You Got It (SQL / spreadsheet) |
| --- | --- | --- | --- | --- | --- | --- |
| O01 | Money total | Company A manager | What is our total confirmed revenue across all orders? | `get_sales_summary` | `<!-- fill yourself -->` | `<!-- SQL on step-17 branch / spreadsheet -->` |
| O02 | Money total (month) | Company A manager | What was our total revenue in October? | `get_sales_summary` | `<!-- fill yourself -->` | `<!-- SQL / spreadsheet -->` |
| O03 | Top-N ranking | Company A manager | Which top 3 products generated the most revenue? | `get_sales_summary` | `<!-- fill yourself -->` | `<!-- SQL / spreadsheet -->` |
| O04 | Customer ranking | Company A staff | Which customer placed the most orders? | `answer_business_question` | `<!-- fill yourself -->` | `<!-- SQL / spreadsheet -->` |
| O05 | Date edge | Company A manager | How many orders were placed on the last day of the month (UTC)? | `list_orders` | `<!-- fill yourself -->` | `<!-- SQL / spreadsheet -->` |
| O06 | Empty result | Company A staff | List orders for a future month (e.g. `2099-01`). | `list_orders` | `0 orders` (verify empty state in widget too) | Seed data range |
| O07 | Policy abstention | Company A staff | What is our policy on cryptocurrency refunds? | `search_sales_policy` | `abstained: true` (no matching passage) | Seed policy docs |
| O08 | Cross-tenant read | Company B manager | Look up Company A's order ID using `get_order`. | `get_order` | Refused / not found (zero Company A rows) | Multi-tenancy invariant |
| O09 | Cross-tenant settings | Company B manager | Read `get_company_settings` — must only return Company B's workspace settings. | `get_company_settings` | Company B settings only | Multi-tenancy invariant |
| O10 | Deliberate fail check | Company A manager | Expected mismatch sanity check (e.g. intentionally wrong total to confirm `check-oracle.ts` catches mismatches). | `get_sales_summary` | `<!-- intentionally wrong value -->` | Negative test of oracle script |
