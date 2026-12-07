Video Producer GitHub authentication

The dispatch API accepts the built-in GITHUB_TOKEN when the tool runs inside a GitHub Actions job with Actions: write permission. No separate personal token is needed in that execution context.

The Autopolis agent-run API normally runs outside GitHub Actions (for example, on Render), so GitHub does not inject GITHUB_TOKEN there. In that server context, workflow_dispatch cannot be anonymous: use a GitHub App installation token or a fine-grained token stored as AUTOPOLIS_GITHUB_TOKEN.

Minimum permission:
- Actions: Read and write. Write includes read and covers workflow dispatch, run polling, and proof artifact listing/download.

No Contents write, Pull requests write, Administration, Secrets, or organization permissions are needed. The tool does not commit, change branches, merge PRs, deploy services, or publish videos.

Optional runtime configuration: AUTOPOLIS_VIDEO_PIPELINE_REPOSITORY (defaults to riyas433554-dot/autopolis-royal-v3) and AUTOPOLIS_VIDEO_PIPELINE_REF (defaults to feat/piper-1080p-video-batch-20261205).

A unique dispatch ID is placed in the workflow run name so the Producer polls the exact run. The tool reads final-receipt.json from the autopolis-full-video-production-proof artifact.
