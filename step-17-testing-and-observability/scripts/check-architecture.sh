#!/usr/bin/env bash
# Architecture boundary check for learn-mcp-step-17.
# Fails with non-zero exit status if a required folder is missing, a search
# command errors, or any file violates a boundary rule in ARCHITECTURE.md.
#
# What this script CANNOT catch:
# - Semantic/logic bugs inside allowed files (e.g. a missing WHERE org_id = $1;
#   covered by `npm run test:queries` and cross-tenant DB/MCP tests).
# - Dynamic/obfuscated imports (e.g. import("p" + "g")).
# - Model tool-selection regressions (covered by `npm run evals`).
# - Widget visual rendering or wrong business figures (covered by VERIFICATION.md
#   levels 3 and 4).

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_DIR="$ROOT_DIR/src"
WIDGETS_DIR="$ROOT_DIR/widgets"

# Fail closed if expected source folders are missing.
for dir in "$SRC_DIR" "$WIDGETS_DIR"; do
	if [[ ! -d "$dir" ]]; then
		echo "ARCH-FAIL [setup]: required directory missing: $dir" >&2
		exit 1
	fi
done

# Fail closed if grep is unavailable or failing.
printf "ok\n" | grep -E "ok" >/dev/null || {
	echo "ARCH-FAIL [setup]: grep is unavailable or failing" >&2
	exit 1
}

FAILURES=0

check_forbidden() {
	local rule_id="$1"
	local message="$2"
	local search_dir="$3"
	local pattern="$4"
	local allow_csv="${5:-}"

	local matches=""
	if matches="$(grep -rnE --include='*.ts' --include='*.tsx' -- "$pattern" "$search_dir")"; then
		while IFS= read -r line; do
			[[ -z "$line" ]] && continue
			local file_path="${line%%:*}"
			local rel_path="${file_path#"$ROOT_DIR/"}"
			local allowed=0
			if [[ -n "$allow_csv" ]]; then
				IFS=',' read -ra allowed_list <<< "$allow_csv"
				for entry in "${allowed_list[@]}"; do
					if [[ "$rel_path" == "$entry" ]]; then
						allowed=1
						break
					fi
				done
			fi
			if [[ "$allowed" -eq 0 ]]; then
				echo "ARCH-FAIL [$rule_id]: $message"
				echo "  -> ${rel_path}:${line#*:}"
				FAILURES=$((FAILURES + 1))
			fi
		done <<< "$matches"
	else
		local rc=$?
		if [[ "$rc" -ne 1 ]]; then
			echo "ARCH-FAIL [$rule_id]: grep failed with exit code $rc" >&2
			exit 1
		fi
	fi
}

# R1a: Runtime import from 'pg' only in src/db.ts (domain modules may use `import type`).
matches_pg=""
if matches_pg="$(grep -rnE --include='*.ts' --include='*.tsx' 'from[[:space:]]+["'\'']pg["'\'']' "$SRC_DIR")"; then
	while IFS= read -r line; do
		[[ -z "$line" ]] && continue
		file_path="${line%%:*}"
		rel_path="${file_path#"$ROOT_DIR/"}"
		[[ "$rel_path" == "src/db.ts" ]] && continue
		[[ "$line" =~ import[[:space:]]+type[[:space:]]+ ]] && continue
		echo "ARCH-FAIL [R1-pg-runtime-import]: Runtime import from 'pg' is only allowed in src/db.ts."
		echo "  -> ${rel_path}:${line#*:}"
		FAILURES=$((FAILURES + 1))
	done <<< "$matches_pg"
else
	rc=$?
	if [[ "$rc" -ne 1 ]]; then
		echo "ARCH-FAIL [R1-pg-runtime-import]: grep failed with exit code $rc" >&2
		exit 1
	fi
fi

# R1b: Only src/db.ts may instantiate `new Client(...)` or call `set_config(...)`.
check_forbidden \
	"R1-new-pg-client" \
	"Only src/db.ts may instantiate Postgres Client directly." \
	"$SRC_DIR" \
	'new[[:space:]]+Client[[:space:]]*\(' \
	"src/db.ts"

check_forbidden \
	"R1-set-config" \
	"Only src/db.ts may call set_config('app.tenant_id', ...)." \
	"$SRC_DIR" \
	'set_config[[:space:]]*\(' \
	"src/db.ts"

# R2: Widgets may never import pg or server-only database/auth helpers.
check_forbidden \
	"R2-widgets-server-import" \
	"Widgets must not import pg or server modules." \
	"$WIDGETS_DIR" \
	'from[[:space:]]+["'\''](pg|\.\./src/(db|auth|tenant|settings|user-state|imports|sales-report-workflow))' \
	""

# R3: tenantKey and tenantObjectName are defined only in src/tenant.ts and called only by their helpers.
check_forbidden \
	"R3-tenant-key-helper" \
	"tenantKey() is restricted to src/tenant.ts and src/settings.ts." \
	"$SRC_DIR" \
	'tenantKey[[:space:]]*\(' \
	"src/tenant.ts,src/settings.ts"

check_forbidden \
	"R3-tenant-do-helper" \
	"tenantObjectName() is restricted to src/tenant.ts and src/user-state.ts." \
	"$SRC_DIR" \
	'tenantObjectName[[:space:]]*\(' \
	"src/tenant.ts,src/user-state.ts"

# R4: No InputSchema may accept orgId, org_id, userId, or user_id.
if grep -rnE --include='*.ts' 'InputSchema|Schema[[:space:]]*=' "$SRC_DIR" >/dev/null; then
	node_check="$(node -e '
		const fs = require("fs");
		const path = require("path");
		const srcDir = process.argv[1];
		const bad = [];
		for (const f of fs.readdirSync(srcDir).filter(x => x.endsWith(".ts"))) {
			const text = fs.readFileSync(path.join(srcDir, f), "utf8");
			const re = /const\s+([A-Za-z0-9_]*Schema)\s*=\s*z\.object\(\{([\s\S]*?)\}\)/g;
			let m;
			while ((m = re.exec(text)) !== null) {
				const name = m[1];
				if (/OutputSchema/.test(name)) continue;
				if (/(?:^|[\s,{])(?:orgId|org_id|userId|user_id)\s*:\s*z\./m.test(m[2])) {
					const line = text.slice(0, m.index).split(/\r?\n/).length;
					bad.push(`src/${f}:${line}: ${name} exposes tenant/user id field`);
				}
			}
		}
		if (bad.length) {
			console.log(bad.join("\n"));
			process.exit(2);
		}
	' "$SRC_DIR" 2>&1)" || {
		rc=$?
		if [[ "$rc" -eq 2 ]]; then
			while IFS= read -r b; do
				[[ -z "$b" ]] && continue
				echo "ARCH-FAIL [R4-no-tenant-input]: $b"
				FAILURES=$((FAILURES + 1))
			done <<< "$node_check"
		else
			echo "ARCH-FAIL [R4-no-tenant-input]: checker error ($rc): $node_check" >&2
			exit 1
		fi
	}
fi

# R5: Only src/auth.ts may read BETTER_AUTH_SECRET.
check_forbidden \
	"R5-auth-secret-boundary" \
	"Only src/auth.ts may reference BETTER_AUTH_SECRET." \
	"$SRC_DIR" \
	'BETTER_AUTH_SECRET' \
	"src/auth.ts"

# R6: Never import deprecated @modelcontextprotocol/sdk (v1) or McpAgent.
check_forbidden \
	"R6-no-mcp-v1-or-agent" \
	"Deprecated @modelcontextprotocol/sdk (v1) and McpAgent are forbidden." \
	"$SRC_DIR" \
	'@modelcontextprotocol/sdk|\bMcpAgent\b' \
	""

# R7: Domain modules must never import src/index.ts (composition root).
check_forbidden \
	"R7-no-index-import" \
	"Helper modules must not import src/index.ts." \
	"$SRC_DIR" \
	'from[[:space:]]+["'\'']\./index\.ts["'\'']' \
	""

if [[ "$FAILURES" -gt 0 ]]; then
	echo ""
	echo "Architecture check FAILED with $FAILURES violation(s)."
	exit 1
fi

echo "Architecture check PASSED (R1-R7 verified across src/ and widgets/)."
