export interface OrderSummaryRow {
	orderId: string;
	orderDate: string;
	status: string;
	customerId: string;
	customerName: string;
	city: string;
	lineCount: number;
	totalPkr: number;
}

export interface ListOrdersPayload {
	summary: string;
	orders: OrderSummaryRow[];
	count: number;
	hasMore: boolean;
	nextCursor: string | null;
}

export interface OrderLineDetail {
	lineNo: number;
	productId: string;
	productName: string;
	quantity: number;
	unitPricePkr: number;
	lineTotalPkr: number;
}

export interface OrderDetailPayload {
	orderId: string;
	orderDate: string;
	status: string;
	customerId: string;
	customerName: string;
	city: string;
	lineCount: number;
	orderTotalPkr: number;
	lines: OrderLineDetail[];
}

export interface SalesSummaryPayload {
	groupBy: "month" | "product" | "customer";
	summary: string;
	totals: {
		orderCount: number;
		unitsSold: number;
		revenuePkr: number;
	};
	rows: Array<Record<string, string | number | null>>;
	rowCount: number;
}

export interface OrderFormCatalogPayload {
	summary: string;
	customers: Array<{
		customerId: string;
		name: string;
		city: string;
	}>;
	products: Array<{
		productId: string;
		name: string;
		category: string;
		catalogPricePkr: number;
	}>;
	defaultOrderDate: string;
	defaultStatus: "pending" | "confirmed";
}

export interface CreateOrderResultPayload {
	summary: string;
	order: OrderDetailPayload;
}
