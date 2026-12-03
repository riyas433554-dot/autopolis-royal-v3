#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

: "${DATABASE_URL:?DATABASE_URL must point to the disposable CI database}"

case "$DATABASE_URL" in
  *localhost*|*127.0.0.1*) ;;
  *)
    echo "Refusing to run migration replay against a non-local database." >&2
    exit 1
    ;;
esac

python3 scripts/migration-replay/verify_manifest.py

already_migrated="$(psql "$DATABASE_URL" -X -Atqc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('companies','agents','agent_lifecycle_profiles')")"
if [[ "$already_migrated" != "0" ]]; then
  echo "Refusing replay: application tables already exist in the target database." >&2
  exit 1
fi

mapfile -t migration_files < <(
  python3 -c 'import json; print("\n".join(m["source_path"] for m in json.load(open("supabase/recovery/applied-chain-manifest.json", encoding="utf-8"))["migrations"]))'
)

if [[ "${#migration_files[@]}" -ne 31 ]]; then
  echo "Expected 31 applied migration files, got ${#migration_files[@]}." >&2
  exit 1
fi

for file in "${migration_files[@]}"; do
  echo "Applying $file"
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "$file"
done

echo "PASS applied all 31 recorded production migrations in version order"
