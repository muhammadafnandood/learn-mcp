declare module "*.sql?raw" {
	const sql: string;
	export default sql;
}

declare module "*.ts?raw" {
	const source: string;
	export default source;
}

declare module "*.tsx?raw" {
	const source: string;
	export default source;
}

declare module "*.md?raw" {
	const markdown: string;
	export default markdown;
}
