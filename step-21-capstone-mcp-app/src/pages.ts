const BASE_STYLES = `
	* { box-sizing: border-box; }
	body {
		margin: 0;
		min-height: 100vh;
		display: grid;
		place-items: center;
		padding: 24px;
		font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
		background: radial-gradient(circle at 20% 20%, rgba(37, 99, 235, 0.22), transparent 45%),
			radial-gradient(circle at 80% 80%, rgba(6, 182, 212, 0.16), transparent 45%),
			#0b1120;
		color: #e2e8f0;
	}
	.card {
		width: 100%;
		max-width: 440px;
		background: rgba(30, 41, 59, 0.92);
		backdrop-filter: blur(12px);
		border: 1px solid rgba(148, 163, 184, 0.2);
		border-radius: 16px;
		padding: 28px;
		box-shadow: 0 24px 48px rgba(0, 0, 0, 0.45);
	}
	h1 { margin: 0 0 8px; font-size: 1.25rem; }
	p { margin: 0 0 16px; color: #94a3b8; font-size: 0.92rem; line-height: 1.45; }
	.tabs { display: flex; gap: 8px; margin-bottom: 16px; }
	.tab {
		flex: 1;
		padding: 8px 12px;
		border-radius: 8px;
		border: 1px solid #334155;
		background: #0f172a;
		color: #cbd5e1;
		cursor: pointer;
		font-weight: 600;
	}
	.tab.active { background: #2563eb; border-color: #2563eb; color: #ffffff; }
	label { display: block; font-size: 0.85rem; margin: 12px 0 6px; color: #cbd5e1; }
	input, select {
		width: 100%;
		padding: 10px 12px;
		border-radius: 8px;
		border: 1px solid #475569;
		background: #0f172a;
		color: #f8fafc;
		font-size: 0.95rem;
	}
	.actions { display: flex; gap: 10px; margin-top: 18px; }
	button.primary {
		width: 100%;
		margin-top: 18px;
		padding: 10px 14px;
		border: 0;
		border-radius: 8px;
		background: #2563eb;
		color: #ffffff;
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
	}
	.actions button.primary { margin-top: 0; }
	button.secondary {
		width: 100%;
		padding: 10px 14px;
		border: 1px solid #475569;
		border-radius: 8px;
		background: transparent;
		color: #e2e8f0;
		font-weight: 600;
		cursor: pointer;
	}
	.error {
		margin-top: 12px;
		padding: 10px;
		border-radius: 8px;
		background: rgba(239, 68, 68, 0.15);
		border: 1px solid rgba(239, 68, 68, 0.4);
		color: #fecaca;
		font-size: 0.88rem;
		display: none;
	}
	.meta {
		background: #0f172a;
		border: 1px solid #334155;
		border-radius: 8px;
		padding: 12px;
		font-size: 0.86rem;
		margin-bottom: 14px;
		word-break: break-word;
	}
	.meta div + div { margin-top: 6px; }
	.hidden { display: none; }
`;

export function renderLoginPage(): Response {
	const html = `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<title>Sign in — Stockroom MCP Sales</title>
	<style>${BASE_STYLES}</style>
</head>
<body>
	<main class="card">
		<h1>Stockroom MCP Sales</h1>
		<p>Sign in or create an account to connect your MCP client. A personal company workspace is created automatically on first sign-up.</p>

		<div class="tabs">
			<button type="button" id="tab-signin" class="tab active">Sign in</button>
			<button type="button" id="tab-signup" class="tab">Create account</button>
		</div>

		<form id="auth-form">
			<div id="name-row" class="hidden">
				<label for="name">Full name</label>
				<input id="name" name="name" type="text" autocomplete="name" placeholder="Ali Raza" />
			</div>

			<label for="email">Email</label>
			<input id="email" name="email" type="email" required autocomplete="email" placeholder="rep@company.com" />

			<label for="password">Password</label>
			<input id="password" name="password" type="password" required minlength="8" autocomplete="current-password" placeholder="At least 8 characters" />

			<div id="error-box" class="error"></div>
			<button type="submit" id="submit-btn" class="primary">Sign in</button>
			<button type="button" id="demo-btn" class="secondary hidden" style="margin-top: 10px;">
				Open Local Demo Workspace (1-Click)
			</button>
		</form>
	</main>

	<script>
		let mode = "signin";
		const tabSignin = document.getElementById("tab-signin");
		const tabSignup = document.getElementById("tab-signup");
		const nameRow = document.getElementById("name-row");
		const nameInput = document.getElementById("name");
		const submitBtn = document.getElementById("submit-btn");
		const errorBox = document.getElementById("error-box");
		const form = document.getElementById("auth-form");

		function setMode(next) {
			mode = next;
			const isSignup = mode === "signup";
			tabSignin.classList.toggle("active", !isSignup);
			tabSignup.classList.toggle("active", isSignup);
			nameRow.classList.toggle("hidden", !isSignup);
			nameInput.required = isSignup;
			submitBtn.textContent = isSignup ? "Create account" : "Sign in";
			errorBox.style.display = "none";
		}

		tabSignin.addEventListener("click", () => setMode("signin"));
		tabSignup.addEventListener("click", () => setMode("signup"));

		const demoBtn = document.getElementById("demo-btn");
		if (demoBtn && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")) {
			demoBtn.classList.remove("hidden");
			demoBtn.addEventListener("click", async () => {
				demoBtn.disabled = true;
				demoBtn.textContent = "Opening Demo Workspace...";
				document.getElementById("email").value = "demo@stockroom.local";
				document.getElementById("password").value = "DemoPassword123!";
				setMode("signin");
				form.requestSubmit();
			});
		}

		form.addEventListener("submit", async (e) => {
			e.preventDefault();
			errorBox.style.display = "none";
			submitBtn.disabled = true;

			const email = document.getElementById("email").value.trim();
			const password = document.getElementById("password").value;
			const name = nameInput.value.trim();

			const endpoint = mode === "signup" ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email";
			const payload = mode === "signup" ? { name, email, password } : { email, password };

			try {
				const res = await fetch(endpoint, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					credentials: "same-origin",
					body: JSON.stringify(payload),
				});
				const data = await res.json().catch(() => ({}));
				if (!res.ok) {
					errorBox.textContent = data.message || data.error_description || "Authentication failed.";
					errorBox.style.display = "block";
					submitBtn.disabled = false;
					return;
				}

				const next = new URLSearchParams(window.location.search).get("next");
				if (next && next.startsWith("/") && !next.startsWith("//")) {
					window.location.assign(next);
				} else if (window.location.search && new URLSearchParams(window.location.search).has("client_id")) {
					window.location.assign("/api/auth/oauth2/authorize" + window.location.search);
				} else {
					window.location.assign("/");
				}
			} catch (err) {
				errorBox.textContent = err instanceof Error ? err.message : "Network error.";
				errorBox.style.display = "block";
				submitBtn.disabled = false;
			}
		});
	</script>
</body>
</html>`;

	return new Response(html, {
		status: 200,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Frame-Options": "DENY",
		},
	});
}

export function renderSelectCompanyPage(): Response {
	const html = `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<title>Choose Company Workspace — Stockroom MCP Sales</title>
	<style>${BASE_STYLES}</style>
</head>
<body>
	<main class="card">
		<h1>Choose Company Workspace</h1>
		<p>Pick which company this MCP connection will act for. To work in another company later, reconnect your MCP client and pick it here.</p>

		<div class="meta">
			<div><strong>Client:</strong> <span id="client-id">Loading...</span></div>
			<div><strong>Signed in as:</strong> <span id="user-email">Checking session...</span></div>
		</div>

		<label for="org-select">Company workspace</label>
		<select id="org-select" disabled></select>

		<div id="error-box" class="error"></div>

		<button type="button" id="continue-btn" class="primary">Continue</button>
		<button type="button" id="signout-btn" class="secondary" style="margin-top: 10px;">Sign out</button>
	</main>

	<script>
		const params = new URLSearchParams(window.location.search);
		document.getElementById("client-id").textContent = params.get("client_id") || "(unknown)";

		const userEmailEl = document.getElementById("user-email");
		const orgSelect = document.getElementById("org-select");
		const continueBtn = document.getElementById("continue-btn");
		const errorBox = document.getElementById("error-box");

		function showError(msg) {
			errorBox.textContent = msg;
			errorBox.style.display = "block";
		}

		async function loadSessionAndOrgs() {
			const sessionRes = await fetch("/api/auth/get-session", { credentials: "same-origin" });
			const sessionData = await sessionRes.json().catch(() => null);
			if (!sessionData || !sessionData.user) {
				window.location.replace("/login" + window.location.search);
				return;
			}
			userEmailEl.textContent = sessionData.user.email || sessionData.user.name || sessionData.user.id;

			const orgsRes = await fetch("/api/auth/organization/list", { credentials: "same-origin" });
			const orgs = await orgsRes.json().catch(() => []);
			orgSelect.innerHTML = "";
			if (Array.isArray(orgs) && orgs.length > 0) {
				for (const org of orgs) {
					const opt = document.createElement("option");
					opt.value = org.id;
					opt.textContent = org.name;
					if (sessionData.session && sessionData.session.activeOrganizationId === org.id) {
						opt.selected = true;
					}
					orgSelect.appendChild(opt);
				}
				orgSelect.disabled = false;
			} else {
				const opt = document.createElement("option");
				opt.value = "";
				opt.textContent = "Personal Workspace";
				orgSelect.appendChild(opt);
			}
		}

		continueBtn.addEventListener("click", async () => {
			errorBox.style.display = "none";
			continueBtn.disabled = true;

			try {
				if (orgSelect.value) {
					const setRes = await fetch("/api/auth/organization/set-active", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						credentials: "same-origin",
						body: JSON.stringify({ organizationId: orgSelect.value }),
					});
					if (!setRes.ok) {
						const errData = await setRes.json().catch(() => ({}));
						showError(errData.message || "Could not select company workspace.");
						continueBtn.disabled = false;
						return;
					}
				}

				const isOAuthFlow = params.has("client_id") || params.has("redirect_uri") || params.has("response_type");
				if (!isOAuthFlow) {
					const next = params.get("next");
					window.location.assign(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
					return;
				}

				const res = await fetch("/api/auth/oauth2/continue", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					credentials: "same-origin",
					body: JSON.stringify({
						selected: true,
						oauth_query: window.location.search.slice(1),
					}),
				});
				const data = await res.json().catch(() => ({}));
				if (!res.ok || !data.url) {
					showError(data.message || data.error_description || "Company selection failed.");
					continueBtn.disabled = false;
					return;
				}
				window.location.assign(data.url);
			} catch (err) {
				showError(err instanceof Error ? err.message : "Network error.");
				continueBtn.disabled = false;
			}
		});

		const signoutBtn = document.getElementById("signout-btn");
		if (signoutBtn) {
			signoutBtn.addEventListener("click", async () => {
				signoutBtn.disabled = true;
				await fetch("/api/auth/sign-out", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					credentials: "same-origin",
					body: "{}",
				}).catch(() => null);
				window.location.assign("/login?next=%2F");
			});
		}

		loadSessionAndOrgs().catch((err) => {
			showError(err instanceof Error ? err.message : "Failed to load companies.");
		});
	</script>
</body>
</html>`;

	return new Response(html, {
		status: 200,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Frame-Options": "DENY",
		},
	});
}

export function renderConsentPage(): Response {
	const html = `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<title>Authorize Access — Stockroom MCP Sales</title>
	<style>${BASE_STYLES}</style>
</head>
<body>
	<main class="card">
		<h1>Authorize MCP Client</h1>
		<p>Review the client and company workspace before granting access to that company's sales data. A connection works for one company: to switch companies later, reconnect and pick another one here.</p>

		<div class="meta">
			<div><strong>Client:</strong> <span id="client-id">Loading...</span></div>
			<div><strong>Scopes:</strong> <span id="scopes">Loading...</span></div>
			<div><strong>Signed in as:</strong> <span id="user-email">Checking session...</span></div>
		</div>

		<label for="org-select">Company workspace</label>
		<select id="org-select" disabled></select>

		<div id="error-box" class="error"></div>

		<div class="actions">
			<button type="button" id="deny-btn" class="secondary">Deny</button>
			<button type="button" id="allow-btn" class="primary">Allow access</button>
		</div>
	</main>

	<script>
		const params = new URLSearchParams(window.location.search);
		document.getElementById("client-id").textContent = params.get("client_id") || "(unknown)";
		document.getElementById("scopes").textContent = params.get("scope") || "openid profile email";

		const userEmailEl = document.getElementById("user-email");
		const orgSelect = document.getElementById("org-select");
		const allowBtn = document.getElementById("allow-btn");
		const denyBtn = document.getElementById("deny-btn");
		const errorBox = document.getElementById("error-box");

		function showError(msg) {
			errorBox.textContent = msg;
			errorBox.style.display = "block";
		}

		async function loadSessionAndOrgs() {
			const sessionRes = await fetch("/api/auth/get-session", { credentials: "same-origin" });
			const sessionData = await sessionRes.json().catch(() => null);
			if (!sessionData || !sessionData.user) {
				window.location.replace("/login" + window.location.search);
				return;
			}
			userEmailEl.textContent = sessionData.user.email || sessionData.user.name || sessionData.user.id;

			const orgsRes = await fetch("/api/auth/organization/list", { credentials: "same-origin" });
			const orgs = await orgsRes.json().catch(() => []);
			orgSelect.innerHTML = "";
			if (Array.isArray(orgs) && orgs.length > 0) {
				for (const org of orgs) {
					const opt = document.createElement("option");
					opt.value = org.id;
					opt.textContent = org.name;
					if (sessionData.session && sessionData.session.activeOrganizationId === org.id) {
						opt.selected = true;
					}
					orgSelect.appendChild(opt);
				}
				orgSelect.disabled = orgs.length <= 1;
			} else {
				const opt = document.createElement("option");
				opt.value = "";
				opt.textContent = "Personal Workspace";
				orgSelect.appendChild(opt);
			}
		}

		async function submitConsent(accept) {
			errorBox.style.display = "none";
			allowBtn.disabled = true;
			denyBtn.disabled = true;

			try {
				if (accept && orgSelect.value) {
					await fetch("/api/auth/organization/set-active", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						credentials: "same-origin",
						body: JSON.stringify({ organizationId: orgSelect.value }),
					});
				}

				const res = await fetch("/api/auth/oauth2/consent", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					credentials: "same-origin",
					body: JSON.stringify({
						accept,
						oauth_query: window.location.search.slice(1),
					}),
				});
				const data = await res.json().catch(() => ({}));
				if (!res.ok || !data.url) {
					showError(data.message || data.error_description || "Consent request failed.");
					allowBtn.disabled = false;
					denyBtn.disabled = false;
					return;
				}
				window.location.assign(data.url);
			} catch (err) {
				showError(err instanceof Error ? err.message : "Network error.");
				allowBtn.disabled = false;
				denyBtn.disabled = false;
			}
		}

		allowBtn.addEventListener("click", () => submitConsent(true));
		denyBtn.addEventListener("click", () => submitConsent(false));

		const signoutBtn = document.getElementById("signout-btn");
		if (signoutBtn) {
			signoutBtn.addEventListener("click", async () => {
				signoutBtn.disabled = true;
				await fetch("/api/auth/sign-out", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					credentials: "same-origin",
					body: "{}",
				}).catch(() => null);
				window.location.assign("/login?next=%2F");
			});
		}

		loadSessionAndOrgs().catch((err) => {
			showError(err instanceof Error ? err.message : "Failed to load session.");
		});
	</script>
</body>
</html>`;

	return new Response(html, {
		status: 200,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Frame-Options": "DENY",
		},
	});
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function renderSimplePage(title: string, bodyHtml: string, status = 200): Response {
	const html = `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<title>${escapeHtml(title)} — Stockroom MCP Sales</title>
	<style>${BASE_STYLES}</style>
</head>
<body>
	<main class="card">
		<h1>${escapeHtml(title)}</h1>
		${bodyHtml}
	</main>
</body>
</html>`;

	return new Response(html, {
		status,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Frame-Options": "DENY",
		},
	});
}

export function renderInvitationPage(input: {
	organizationName: string;
	email: string;
	role: string;
	status: string;
	invitationId: string;
	canAccept: boolean;
	message: string;
}): Response {
	const meta = `
		<div class="meta">
			<div><strong>Company:</strong> ${escapeHtml(input.organizationName)}</div>
			<div><strong>Invited email:</strong> ${escapeHtml(input.email)}</div>
			<div><strong>Role:</strong> ${escapeHtml(input.role)}</div>
		</div>`;

	const body = input.canAccept
		? `${meta}
		<p>${escapeHtml(input.message)}</p>
		<form method="post" action="/accept-invitation">
			<input type="hidden" name="id" value="${escapeHtml(input.invitationId)}" />
			<button type="submit" class="primary">Accept invitation</button>
		</form>`
		: `${meta}
		<p>${escapeHtml(input.message)}</p>`;

	return renderSimplePage("Company invitation", body, input.canAccept ? 200 : 403);
}

export function renderStatusPage(title: string, message: string, status = 200): Response {
	const body = `<p>${escapeHtml(message)}</p>
		<p>You can now reconnect your MCP client, or go to <a href="/login" style="color:#93c5fd">sign in</a>.</p>`;
	return renderSimplePage(title, body, status);
}
