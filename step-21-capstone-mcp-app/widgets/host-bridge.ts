import {
	useApp,
	useDocumentTheme,
	useHostFonts,
	useHostStyleVariables,
} from "@modelcontextprotocol/ext-apps/react";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { useCallback, useEffect, useState } from "react";

export function formatPkr(amount: number): string {
	return `PKR ${Number(amount || 0).toLocaleString("en-US", {
		maximumFractionDigits: 2,
	})}`;
}

export function extractStructuredPayload<T>(result: CallToolResult | null): T | null {
	if (!result) return null;
	if (result.structuredContent && typeof result.structuredContent === "object") {
		return result.structuredContent as T;
	}
	const firstText = result.content?.find((item) => item.type === "text");
	if (firstText && "text" in firstText && typeof firstText.text === "string") {
		try {
			return JSON.parse(firstText.text) as T;
		} catch {
			return null;
		}
	}
	return null;
}

export function extractErrorText(result: CallToolResult | null): string | null {
	if (!result?.isError) return null;
	const firstText = result.content?.find((item) => item.type === "text");
	if (firstText && "text" in firstText && typeof firstText.text === "string") {
		return firstText.text;
	}
	return "The tool returned an error. Please try again.";
}

export interface McpWidgetState<TData> {
	data: TData | null;
	toolInput: Record<string, unknown> | null;
	isConnected: boolean;
	isCancelled: boolean;
	toolError: string | null;
	connectError: string | null;
	superseded: boolean;
	safeAreaPadding: { top: number; right: number; bottom: number; left: number };
	callTool: <TResult>(
		name: string,
		args: Record<string, unknown>,
	) => Promise<{ data: TResult | null; error: string | null }>;
	sendChatMessage: (text: string) => Promise<void>;
}

/**
 * Shared standard MCP Apps React hook (`@modelcontextprotocol/ext-apps/react`).
 * Uses zero client-specific APIs so the same widget bundle works in Claude and ChatGPT.
 */
export function useMcpWidget<TData>(widgetName: string): McpWidgetState<TData> {
	const [data, setData] = useState<TData | null>(null);
	const [toolInput, setToolInput] = useState<Record<string, unknown> | null>(null);
	const [isCancelled, setIsCancelled] = useState(false);
	const [toolError, setToolError] = useState<string | null>(null);
	const [superseded, setSuperseded] = useState(false);

	const { app, isConnected, error } = useApp({
		appInfo: { name: widgetName, version: "1.0.0" },
		capabilities: {},
		autoResize: true,
		onAppCreated: (createdApp) => {
			createdApp.ontoolinput = (params) => {
				setIsCancelled(false);
				setToolInput((params.arguments as Record<string, unknown>) ?? null);
			};
			createdApp.ontoolresult = (result) => {
				setIsCancelled(false);
				const errText = extractErrorText(result as unknown as CallToolResult);
				if (errText) {
					setToolError(errText);
					setData(null);
					return;
				}
				setToolError(null);
				const parsed = extractStructuredPayload<TData>(result as unknown as CallToolResult);
				setData(parsed);
			};
			createdApp.ontoolcancelled = () => {
				setIsCancelled(true);
			};
		},
	});

	const hostContext = app?.getHostContext() ?? null;
	useHostStyleVariables(app, hostContext);
	useHostFonts(app, hostContext);
	const theme = useDocumentTheme();

	useEffect(() => {
		const isDark = theme === "dark";
		document.documentElement.classList.toggle("dark", isDark);
		document.documentElement.classList.toggle("light", theme === "light");
	}, [theme]);

	// Mark older widget instances in the same transcript softly inactive when a newer one mounts.
	useEffect(() => {
		if (typeof BroadcastChannel === "undefined") return;
		const seq = Date.now() + Math.random();
		const channel = new BroadcastChannel(`stockroom:${widgetName}`);
		channel.onmessage = (event) => {
			const incoming = (event.data as { seq?: number } | null)?.seq;
			if (typeof incoming === "number" && incoming > seq) {
				setSuperseded(true);
			}
		};
		channel.postMessage({ seq });
		return () => {
			channel.close();
		};
	}, [widgetName]);

	const callTool = useCallback(
		async <TResult>(
			name: string,
			args: Record<string, unknown>,
		): Promise<{ data: TResult | null; error: string | null }> => {
			if (!app || !isConnected) {
				try {
					const response = await fetch("/api/app/call", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						credentials: "same-origin",
						body: JSON.stringify({ tool: name, args }),
					});
					const json = (await response.json().catch(() => null)) as {
						ok?: boolean;
						result?: TResult;
						error?: string;
					} | null;
					if (!response.ok || !json?.ok) {
						return {
							data: null,
							error: json?.error ?? `Request failed (${response.status})`,
						};
					}
					return { data: json.result ?? null, error: null };
				} catch (err) {
					return {
						data: null,
						error: err instanceof Error ? err.message : "Could not call backend API.",
					};
				}
			}
			try {
				const raw = (await app.callServerTool({
					name,
					arguments: args,
				})) as unknown as CallToolResult;
				const errText = extractErrorText(raw);
				if (errText) {
					return { data: null, error: errText };
				}
				return { data: extractStructuredPayload<TResult>(raw), error: null };
			} catch (err) {
				return {
					data: null,
					error: err instanceof Error ? err.message : "Could not call server tool.",
				};
			}
		},
		[app, isConnected],
	);

	const sendChatMessage = useCallback(
		async (text: string) => {
			if (!app || superseded) return;
			await app.sendMessage({
				role: "user",
				content: [{ type: "text", text }],
			});
		},
		[app, superseded],
	);

	const insets = hostContext?.safeAreaInsets;
	return {
		data,
		toolInput,
		isConnected,
		isCancelled,
		toolError,
		connectError: error ? error.message : null,
		superseded,
		safeAreaPadding: {
			top: insets?.top ?? 12,
			right: insets?.right ?? 12,
			bottom: insets?.bottom ?? 12,
			left: insets?.left ?? 12,
		},
		callTool,
		sendChatMessage,
	};
}
