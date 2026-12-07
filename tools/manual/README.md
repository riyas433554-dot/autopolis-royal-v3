# Local video-agent worker (Termux / Debian)

This worker runs Scene Artist and image Reviewer calls on the same machine as FreeLLMAPI. It deliberately refuses remote endpoints: a GitHub-hosted runner cannot reach `localhost:3001` on your phone.

## Configure FreeLLMAPI

1. Start FreeLLMAPI and open `http://localhost:3001`.
2. Add at least one provider with a vision-capable model enabled in the Fallback Chain.
3. Copy the unified API key from the dashboard. Do not put it in Git.

In Termux:

```sh
export FREELLMAPI_API_KEY='paste-your-local-unified-key-here'
export AUTOPOLIS_LLM_BASE_URL='http://localhost:3001/v1/chat/completions'
export AUTOPOLIS_LLM_MODEL='auto'
```

`auto` is important: FreeLLMAPI's OpenAI-compatible route filters to vision-capable models when an image is present and returns `422 no_vision_model` if none is enabled.

## Verify one real image call

```sh
node tools/manual/vision-provider-smoke.mjs /absolute/path/to/small-test-image.png
```

Expected output includes `verified: true`, the routed model, image byte count and one-line description. This script is intentionally outside Node's test auto-discovery.

## Run a local Scene Artist / Reviewer bundle

Prepare a `jobs.json` with one Scene Artist job and at least one Reviewer job for each shot. Reviewer jobs must point to real still-image files on this device.

```sh
node tools/local-video-agent-worker.mjs --input jobs.json --output ./scene-bundle
```

The worker writes `shot-NN/scene.py`, `shot-NN/review-N.json`, and `manifest.json`. It records endpoint/model/action hashes but never writes the unified API key.

**Current integration boundary:** this local bundle producer is implemented, but PR #162's GitHub E2E workflow does not yet consume a `scene_bundle_branch` input or dispatch from this worker. Do not treat `ready_for_local_bundle_consumption` as a completed GitHub render until that bridge is added and tested.


## One-shot Debian / Termux vision-to-CI proof

Keep FreeLLMAPI bound to loopback. Set its unified key only in your shell environment; never commit it or paste it into chat.

```sh
export FREELLMAPI_API_KEY='YOUR_LOCAL_UNIFIED_KEY'
export AUTOPOLIS_LLM_BASE_URL='http://127.0.0.1:3001/v1/chat/completions'
export AUTOPOLIS_LLM_MODEL='auto'
node tools/manual/freellmapi-vision-check.mjs /absolute/path/to/real-test-image.png
```

The check first calls `GET /v1/models`, prints registry vision hints, then makes a real image-input request and prints one description line. A registry hint alone is not proof; the image call must succeed. If no vision model is routed, add an **OpenAI** provider key in the FreeLLMAPI dashboard and enable a vision-capable model in its fallback/routing chain. Keep the key in the dashboard/environment only.

### Dispatch one shot, review it locally, and save the final artifact

Run from a clean clone of this repository with GitHub CLI authenticated (`gh auth status` must pass). If you do not already have a starter scene, generate the existing deterministic Blender scene template:

```sh
PYTHONPATH=scripts python - <<'PY'
from pathlib import Path
import video_production_pipeline as pipeline
pipeline.make_blender_scene(Path('scene-seed.py'), 1)
PY
```

Create the one-shot JSON plan:

```sh
cat > shot-plan.json <<'JSON'
{
  "shot_id": "shot-01",
  "shot_index": 1,
  "duration_seconds": 3,
  "camera": "wide establishing dolly",
  "visual": "rainy futuristic city alley at blue hour"
}
JSON
```

Then run:

```sh
node tools/local-scene-bundle-worker.mjs \
  --scene ./path/to/starting-scene.py \
  --shot-plan ./shot-plan.json \
  --vision-image ./path/to/real-test-image.png \
  --repo riyas433554-dot/autopolis-royal-v3 \
  --workflow-ref feat/q3-local-bundle-bridge-20261207 \
  --output ./artifacts/q3-one-shot-proof
```

The worker performs Scene Artist and Reviewer calls on this device, creates a short-lived `scene-runs/<id>` branch, and pushes each bundle/review commit to trigger the CI workflow. GitHub requires `workflow_dispatch` workflows to exist on the default branch, so this push-triggered bridge works while the merge plan is held. The worker uses `gh run list`, `gh run watch` and `gh run download` to poll the real run and retrieve five progressive stills. It allows at most three review loops. Each loop's still and `review.json` is saved locally and committed into the final evidence artifact. The branch is deleted only after a vision-approved final artifact has been downloaded; rejected/failed branches remain for diagnosis.

The GitHub-hosted render step makes **zero LLM calls**. It consumes `scene.py`, `shot-plan.json` and `bundle.json`; `bundle.json.executor` is preserved as either `llm_agent` or `script`. Leaving `scene_bundle_branch` empty runs the legacy script fallback, which is explicitly recorded as `executor: script` and is not represented as vision-approved.


## One-command Q3 run

From the repository root on Debian, export `FREELLMAPI_API_KEY` in the shell and run `bash tools/run-q3-one-shot.sh`. The script checks Node/Python/Git/gh, verifies `gh auth status` and HTTPS Git access, creates `scene-seed.py` and a one-shot `shot-plan.json` when missing, then runs the local bundle worker. Reviewer selection happens against the first actual rendered city still; a non-reasoning vision model must return valid JSON confirming buildings, fog and lights before it is pinned. The worker allows at most three review loops.
