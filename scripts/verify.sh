#!/usr/bin/env bash
set -Eeuo pipefail

step() {
  printf '\n===== VERIFY: %s =====\n' "$1"
}

step "npm ci"
npm ci

step "tsc -b"
npx tsc -b

step "lint"
npm run lint

step "test"
npm test

step "build"
npm run build

printf '\n===== VERIFY: PASS =====\n'
