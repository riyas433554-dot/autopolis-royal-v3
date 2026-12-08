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
