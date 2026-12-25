# Cross-Client Manual Test Plan (`learn-mcp-step-18`)

Test URL: `https://learn-mcp-step-18.nainhas080.workers.dev/mcp`

- [ ] **OAuth Sign-In & Company Selection:** Sign in on claude.ai, Claude Desktop, and ChatGPT (`beta` / `alpha` workspaces).
- [ ] **Widgets (`ui://`):** `list_orders` (`OrdersTable`), `get_sales_summary` (`SalesChart`), `open_order_form` (`OrderForm`), and `generate_sales_report` (`TaskStatus`).
- [ ] **Read & Search Tools:** `find_products`, `describe_schema`, `search_sales_policy` (citation + abstention), `get_company_settings`.
- [ ] **Write, Draft & Background Tools:** `create_order`, `add_to_draft`/`submit_draft`, `bulk_import_orders`, `start_sales_report` -> `approve_report`, `list_recent_events`.
- [ ] **Observability Check:** Verify structured logs (`npx cf observability tail --worker learn-mcp-step-18`) and `/health` (`{"ok":true,"service":"learn-mcp-step-18"}`).
