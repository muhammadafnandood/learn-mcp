import { describe, expect, it } from "vitest";
import { CreatePurchaseOrderSchema, ListStockSchema } from "../src/inventory.ts";

describe("Step 21 capstone inventory schemas", () => {
	it("validates stock threshold and purchase order inputs without orgId/userId", () => {
		const stockArgs = ListStockSchema.parse({ lowStockThreshold: 15 });
		expect(stockArgs.lowStockThreshold).toBe(15);
		expect("orgId" in ListStockSchema.shape).toBe(false);
		expect("userId" in ListStockSchema.shape).toBe(false);

		const po = CreatePurchaseOrderSchema.parse({
			supplierId: "SUP-KHI-01",
			productId: "SKU-RICE-25KG",
			quantity: 10,
			notes: "Urgent restock",
		});
		expect(po.quantity).toBe(10);
		expect("orgId" in CreatePurchaseOrderSchema.shape).toBe(false);
	});
});
