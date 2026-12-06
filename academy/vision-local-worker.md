# Local Vision Worker Smoke Test (Termux)

## Decision

Use the local OpenAI-compatible freellmapi endpoint for the first vision proof. Do not put this local endpoint or a local worker token in Render or GitHub Actions: a GitHub-hosted runner cannot reach the phone's `127.0.0.1`.

The runtime now permits an unauthenticated HTTP endpoint only when the hostname is loopback (`localhost`, `127.0.0.1`, or `::1`). Remote endpoints still require an API key and HTTPS. Keep freellmapi bound to loopback; do not expose port 3001 publicly.

## Termux command

From the repository root, with freellmapi already running locally:

```sh
curl -fsS http://127.0.0.1:3001/v1/models
```

Choose a model ID from that response that is actually configured for image input. A model merely appearing in the registry is not proof of vision capability.

```sh
export AUTOPOLIS_LLM_BASE_URL="http://127.0.0.1:3001/v1/chat/completions"
export AUTOPOLIS_LLM_MODEL="PUT_THE_EXACT_VISION_MODEL_ID_HERE"
# Leave AUTOPOLIS_LLM_API_KEY unset when the local server has no auth.
# If local auth is enabled, set AUTOPOLIS_LLM_API_KEY to that local token.
node tools/manual/vision-provider-smoke.mjs "$HOME/path/to/a-real-test-image.png"
```

The image must be a real PNG/JPG/WEBP/GIF, non-empty and at most 5 MiB. A successful result must describe visible objects and colours. An answer saying it cannot see or inspect the image is a failure, not a pass.

## Acceptance

Record the exact provider, model, response, image byte size and `verified: true` output. Do not claim the model is vision-capable until this real image call succeeds. Then repeat with a different image before enabling Academy automated vision receipts.

## Boundary

This proves only the local model's image-input call. It does not yet connect the local worker to the GitHub-hosted Blender pipeline. That runner cannot call phone loopback. A production bridge needs a pull-based worker/scene-bundle handoff or a separately secured HTTPS endpoint; never solve this by exposing an unauthenticated local port.
