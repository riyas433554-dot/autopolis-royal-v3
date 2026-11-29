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

run_advisory() {
  local name="$1"
  shift
  printf '\n===== VERIFY (ADVISORY BASELINE): %s =====\n' "$name"
  if "$@"; then
    printf '===== RESULT: PASS — %s =====\n' "$name"
  else
    local code=$?
    printf '===== RESULT: BASELINE DEBT (%s) — %s (does not mask changed-file lint) =====\n' "$code" "$name"
  fi
}

lint_changed_files() {
  local base_sha="${BASE_SHA:-}"
  if [[ -z "$base_sha" ]]; then
    git fetch --no-tags origin main
    base_sha="$(git merge-base HEAD origin/main)"
  else
    git fetch --no-tags origin "$base_sha"
  fi
  local files
  files="$(git diff --name-only "$base_sha" HEAD -- '*.js' '*.jsx' '*.ts' '*.tsx' | grep -vE '(^|/)(dist|build|coverage|node_modules)/' || true)"
  if [[ -z "$files" ]]; then
    echo "No changed JS/TS files to lint."
    return 0
  fi
  printf 'Linting changed files against base %s:\n%s\n' "$base_sha" "$files"
  printf '%s\n' "$files" | xargs -r npx eslint
}

run_step "npm ci" npm ci
run_step "tsc -b" npx tsc -b
run_advisory "full repository lint (existing baseline debt)" npm run lint
run_step "lint changed JS/TS files" lint_changed_files
run_step "test" npm test
run_step "build" npm run build

if (( failed )); then
  printf '\n===== VERIFY: FAIL — one or more required steps failed =====\n'
  exit 1
fi

printf '\n===== VERIFY: PASS (required checks; full lint baseline reported separately) =====\n'
