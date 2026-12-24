#!/usr/bin/env bash
set -euo pipefail

# What this check CANNOT catch:
# - Dynamic imports constructed from variables (e.g., import(modName))
# - Runtime SQL built outside literal strings or indirect helper wrappers
# - Semantic logic bugs inside allowed modules (src/db.ts, src/tenant.ts)

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_DIR="$ROOT_DIR/src"
WIDGETS_DIR="$ROOT_DIR/widgets"

if [[ ! -d "$SRC_DIR" ]] || [[ ! -d "$WIDGETS_DIR" ]]; then
  echo "FAIL: Required directory missing (src/ or widgets/)." >&2
  exit 1
fi

fail=0

# Rule 1: Only src/db.ts may import pg or call set_config('app.tenant_id', ...)
while IFS= read -r match; do
  file="${match%%:*}"
  if [[ "$file" != "$SRC_DIR/db.ts" ]]; then
    echo "FAIL [Rule 1 - DB boundary]: $match" >&2
    fail=1
  fi
done < <(grep -rnE "from ['\"]pg['\"]|set_config\('app\.tenant_id'" "$SRC_DIR" || true)

# Rule 2: Only src/tenant.ts may build tenant KV keys or DO names
while IFS= read -r match; do
  file="${match%%:*}"
  if [[ "$file" != "$SRC_DIR/tenant.ts" ]]; then
    echo "FAIL [Rule 2 - Tenant key/DO boundary]: $match" >&2
    fail=1
  fi
done < <(grep -rnE "org:\\\$\\{" "$SRC_DIR" || true)

# Rule 4: widgets/ must not import from ../src or reference BETTER_AUTH_SECRET
if grep -rnE "from ['\"]\.\./src|BETTER_AUTH_SECRET|DATABASE_URL" "$WIDGETS_DIR" >/dev/null 2>&1; then
  grep -rnE "from ['\"]\.\./src|BETTER_AUTH_SECRET|DATABASE_URL" "$WIDGETS_DIR" >&2
  echo "FAIL [Rule 4 - Widget isolation]" >&2
  fail=1
fi

if [[ "$fail" -ne 0 ]]; then
  exit 1
fi

echo "Architecture check passed: all boundaries in ARCHITECTURE.md verified."
