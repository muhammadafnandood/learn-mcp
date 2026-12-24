import { isPublicRoutableHost } from "@better-auth/core/utils/host";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Create a Workers-safe Client ID Metadata Document fetcher.
 *
 * Better Auth's `@better-auth/cimd/node` transport uses Node `dns` and `https`
 * connection pinning, which do not work inside Cloudflare Workers. On Workers,
 * `fetch()` handles outbound HTTPS and blocks private networks; this wrapper
 * enforces HTTPS, public-routable hosts, and strict redirect refusal while
 * allowing `304 Not Modified` responses through for ETag revalidation.
 */
export function createCimdFetcher(transport: FetchLike = (input, init) => fetch(input, init)) {
	return async function fetchClientMetadataResource(
		input: RequestInfo | URL,
		init?: RequestInit,
	): Promise<Response> {
		const request = new Request(input, init);
		const url = new URL(request.url);

		if (url.protocol !== "https:") {
			throw new TypeError("CIMD metadata fetch requires an HTTPS URL.");
		}
		if (url.username || url.password || url.hash) {
			throw new TypeError("CIMD metadata URL must not contain credentials or a fragment.");
		}
		if (!isPublicRoutableHost(url.hostname)) {
			throw new TypeError("CIMD metadata host must be a public-routable address.");
		}
		if (request.method !== "GET" && request.method !== "HEAD") {
			throw new TypeError("CIMD metadata fetch supports only GET and HEAD.");
		}

		const response = await transport(request, {
			...init,
			redirect: "manual",
		});

		// Refuse all HTTP redirects (301, 302, 303, 307, 308) and opaque redirects,
		// while letting 304 Not Modified pass through for If-None-Match revalidation.
		if (
			response.redirected ||
			(response.type as string) === "opaqueredirect" ||
			REDIRECT_STATUSES.has(response.status)
		) {
			await response.body?.cancel();
			throw new TypeError(
				`CIMD metadata fetch refused HTTP redirect (${response.status || "opaque"}).`,
			);
		}

		return response;
	};
}

export const fetchClientMetadataResource = createCimdFetcher();
