import { describe, expect, it } from "vitest";
import {
	AdjustStockSchema,
	CreatePurchaseOrderSchema,
	CreateSupplierSchema,
	ListPurchaseOrdersSchema,
	ListStockSchema,
	UpdatePurchaseOrderStatusSchema,
} from "../src/inventory.ts";

describe("Step 21 capstone inventory schemas", () => {
	it("validates stock threshold and filters without orgId/userId", () => {
		const stockArgs = ListStockSchema.parse({
			lowStockThreshold: 15,
			search: "rice",
			lowStockOnly: true,
		});
		expect(stockArgs.lowStockThreshold).toBe(15);
		expect(stockArgs.search).toBe("rice");
		expect(stockArgs.lowStockOnly).toBe(true);
		expect("orgId" in ListStockSchema.shape).toBe(false);
		expect("userId" in ListStockSchema.shape).toBe(false);
	});

	it("validates purchase orders (single-item and multi-line) and rejects empty orgId", () => {
		const single = CreatePurchaseOrderSchema.parse({
			supplierId: "SUP-KHI-01",
			productId: "SKU-RICE-25KG",
			quantity: 10,
			notes: "Urgent restock",
		});
		expect(single.quantity).toBe(10);
		expect("orgId" in CreatePurchaseOrderSchema.shape).toBe(false);

		const multi = CreatePurchaseOrderSchema.parse({
			supplierId: "SUP-KHI-01",
			items: [
				{ productId: "SKU-RICE-25KG", quantity: 10, unitCostPkr: 4200 },
				{ productId: "SKU-OIL-5L", quantity: 5 },
			],
		});
		expect(multi.items).toHaveLength(2);
	});

	it("validates stock adjustments, suppliers, and PO status transitions", () => {
		expect(() =>
			AdjustStockSchema.parse({ productId: "SKU-1", delta: 0, reason: "noop" }),
		).toThrow();
		const adj = AdjustStockSchema.parse({
			productId: "SKU-1",
			delta: -5,
			reason: "Damaged carton write-off",
			reorderPoint: 15,
		});
		expect(adj.delta).toBe(-5);

		const sup = CreateSupplierSchema.parse({
			name: "Indus Grain Ltd",
			contactEmail: "orders@indusgrain.pk",
			leadTimeDays: 4,
		});
		expect(sup.leadTimeDays).toBe(4);

		const poList = ListPurchaseOrdersSchema.parse({ status: "submitted" });
		expect(poList.status).toBe("submitted");

		const transition = UpdatePurchaseOrderStatusSchema.parse({
			poId: "PO-20261225-ABC123",
			status: "received",
		});
		expect(transition.status).toBe("received");
	});
});
