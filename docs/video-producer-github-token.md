Video Producer GitHub token

Use one fine-grained personal access token stored only as AUTOPOLIS_GITHUB_TOKEN. Restrict it to the single selected repository riyas433554-dot/autopolis-royal-v3; do not grant all-repository or organization-wide access.

Required repository permissions:
- Actions: Read and write. Dispatch workflow, poll workflow runs, and list/download proof artifacts.
- Contents: Read-only. Read selected repository/workflow metadata.

No Contents write, Pull requests write, Administration, Secrets, or organization permissions are required. The tool does not commit, change branches, merge PRs, deploy services, or publish videos.

Optional runtime configuration: AUTOPOLIS_VIDEO_PIPELINE_REPOSITORY (defaults to riyas433554-dot/autopolis-royal-v3) and AUTOPOLIS_VIDEO_PIPELINE_REF (defaults to feat/piper-1080p-video-batch-20261205).

A unique dispatch ID is placed in the workflow run name so the Producer polls the exact run. The tool reads final-receipt.json from the autopolis-full-video-production-proof artifact.
