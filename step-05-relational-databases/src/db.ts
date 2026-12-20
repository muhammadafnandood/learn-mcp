import { Client } from "pg";

export class DatabaseConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DatabaseConfigError";
	}
}

/**
 * Connect to Neon Postgres for a single Worker request using node-postgres (`pg`),
 * attaching an error listener right away so dropped connections are logged instead
 * of crashing the request as an unhandled EventEmitter error.
 */
export async function withPgClient<T>(
	connectionString: string | undefined,
	fn: (client: Client) => Promise<T>,
): Promise<T> {
	const dsn = connectionString?.trim();
	if (!dsn) {
		throw new DatabaseConfigError(
			"DATABASE_URL is not configured. Set it in .dev.vars for local dev or via `npx cf workers secrets update DATABASE_URL` for production.",
		);
	}

	const client = new Client({ connectionString: dsn });
	client.on("error", (err) => {
		console.error("[pg] client error:", err.message);
	});

	await client.connect();
	try {
		return await fn(client);
	} finally {
		await client.end().catch((err: unknown) => {
			const msg = err instanceof Error ? err.message : String(err);
			console.error("[pg] client end error:", msg);
		});
	}
}
