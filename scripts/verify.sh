#!/usr/bin/env bash
set -Eeuo pipefail

failed=0

run_step() {
  local name="$1"
  shift
  printf '\n===== VERIFY: %s =====\n' "$name"
  if "$@"; then
    printf '===== RESULT: PASS — %s =====\n' "$name"
  else
    local code=$?
    printf '===== RESULT: FAIL (%s) — %s =====\n' "$code" "$name"
    failed=1
  fi
}

run_step "npm ci" npm ci
run_step "tsc -b" npx tsc -b
run_step "lint" npm run lint
run_step "test" npm test
run_step "build" npm run build

if (( failed )); then
  printf '\n===== VERIFY: FAIL — one or more steps failed =====\n'
  exit 1
fi

printf '\n===== VERIFY: PASS =====\n'
