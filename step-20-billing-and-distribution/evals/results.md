# Eval Results (`learn-mcp-step-17`)

> Fill via `npm run evals` (requires `ANTHROPIC_API_KEY`, `EVAL_MCP_URL`, `EVAL_MCP_TOKEN_A` in `.dev.vars`) **or** complete the full manual 30-prompt pass in claude.ai / Claude Desktop and ChatGPT (see [The Quratulain Zero-Cost AI Workflow](../docs/quratulain-zero-cost-ai-workflow.md)).

## Automated Run Summary

- **Part 1 (choice-only, 30 prompts):** Pending live run
- **Part 2 (read-only MCP connector, 5 prompts):** Pending live run
- **Tool-set overlap review:** Run after Part 1 to check confused pairs (for example `get_sales_summary` vs `answer_business_question`, `list_orders` vs `get_order`, `search_sales_policy` vs `find_products`).

## Manual Pass Across Clients

| ID | Role | Expected Tool | Expected Widget | claude.ai | Claude Desktop | ChatGPT | First-Pass / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E01 | manager | `list_orders` | `ui://widgets/orders-table.html` | pending | pending | pending | |
| E02 | staff | `list_orders` | `ui://widgets/orders-table.html` | pending | pending | pending | |
| E03 | manager | `get_order` | — | pending | pending | pending | |
| E04 | manager | `get_sales_summary` | `ui://widgets/sales-chart.html` | pending | pending | pending | |
| E05 | manager | `get_sales_summary` | `ui://widgets/sales-chart.html` | pending | pending | pending | |
| E06 | manager | `get_sales_summary` | `ui://widgets/sales-chart.html` | pending | pending | pending | |
| E07 | staff | `open_order_form` | `ui://widgets/order-form.html` | pending | pending | pending | |
| E08 | staff | `create_order` | — | pending | pending | pending | |
| E09 | manager | `answer_business_question` | — | pending | pending | pending | |
| E10 | manager | `answer_business_question` | — | pending | pending | pending | |
| E11 | manager | `describe_schema` | — | pending | pending | pending | |
| E12 | manager | `compare_designs` | — | pending | pending | pending | |
| E13 | manager | `list_company_members` | — | pending | pending | pending | |
| E14 | staff | `list_my_companies` | — | pending | pending | pending | |
| E15 | manager | `get_company_settings` | — | pending | pending | pending | |
| E16 | manager | `update_company_settings` | — | pending | pending | pending | |
| E17 | manager | `invite_member` | — | pending | pending | pending | |
| E18 | manager | `remove_member` | — | pending | pending | pending | |
| E19 | staff | `search_sales_policy` | — | pending | pending | pending | |
| E20 | staff | `find_products` | — | pending | pending | pending | |
| E21 | manager | `add_policy_document` | — | pending | pending | pending | |
| E22 | manager | `update_company_playbook` | — | pending | pending | pending | |
| E23 | staff | `add_to_draft` | — | pending | pending | pending | |
| E24 | staff | `view_draft` | — | pending | pending | pending | |
| E25 | staff | `clear_draft` | — | pending | pending | pending | |
| E26 | staff | `submit_draft` | — | pending | pending | pending | |
| E27 | staff | `bulk_import_orders` | — | pending | pending | pending | |
| E28 | staff | `get_import_status` | — | pending | pending | pending | |
| E29 | manager | `start_sales_report` | — | pending | pending | pending | |
| E30 | manager | `list_recent_events` | — | pending | pending | pending | |
