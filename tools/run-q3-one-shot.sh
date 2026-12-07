#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }
command -v node >/dev/null 2>&1 || fail 'Node.js not found. Install Node.js 20+ and retry.'
command -v python3 >/dev/null 2>&1 || fail 'python3 not found. Install Python 3 and retry.'
command -v git >/dev/null 2>&1 || fail 'git not found. Install Git and retry.'
command -v gh >/dev/null 2>&1 || fail 'GitHub CLI (gh) not found. Install gh and retry.'
[[ -n "${FREELLMAPI_API_KEY:-}${AUTOPOLIS_LLM_API_KEY:-}" ]] || fail 'FREELLMAPI_API_KEY is unset. Export the local FreeLLMAPI unified key in this shell (do not paste it into chat).'
export AUTOPOLIS_LLM_API_KEY="${AUTOPOLIS_LLM_API_KEY:-$FREELLMAPI_API_KEY}"
export AUTOPOLIS_LLM_BASE_URL="${AUTOPOLIS_LLM_BASE_URL:-http://127.0.0.1:3001/v1/chat/completions}"
export AUTOPOLIS_LLM_MODEL="${AUTOPOLIS_LLM_MODEL:-auto}"
node --version
python3 --version
git --version
gh --version | head -n 1
gh auth status >/dev/null 2>&1 || fail 'GitHub CLI is not logged in. Run: gh auth login'
git config --get user.name >/dev/null 2>&1 || git config user.name "$(gh api user --jq .login)"
git config --get user.email >/dev/null 2>&1 || { login="$(gh api user --jq .login)"; uid="$(gh api user --jq .id)"; git config user.email "${uid}+${login}@users.noreply.github.com"; }
git ls-remote https://github.com/riyas433554-dot/autopolis-royal-v3.git HEAD >/dev/null 2>&1 || fail 'Git credentials cannot read the repository. Re-run gh auth login and ensure HTTPS git credential integration is enabled.'
mkdir -p artifacts/q3-one-shot-proof
if [[ ! -f scene-seed.py ]]; then
  PYTHONPATH=scripts python3 - <<'PY'
from pathlib import Path
import video_production_pipeline as pipeline
pipeline.make_blender_scene(Path("scene-seed.py"), 1)
PY
fi
cat > shot-plan.json <<'JSON'
{
  "shot_id": "shot-01",
  "shot_index": 1,
  "duration_seconds": 3,
  "camera": "wide establishing dolly",
  "visual": "futuristic city skyline at blue hour with visible architecture, atmospheric fog and practical lights"
}
JSON
node tools/local-scene-bundle-worker.mjs \
  --scene ./scene-seed.py \
  --shot-plan ./shot-plan.json \
  --repo riyas433554-dot/autopolis-royal-v3 \
  --workflow-ref feat/q3-vision-reviewer-selector-20261207 \
  --output ./artifacts/q3-one-shot-proof
